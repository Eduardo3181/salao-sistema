-- Agendamento online, item 6: a cliente confirma o pedido com nome e celular (sem código).
-- Decisão da dona (12/12/2026): o KBLO360 não paga mensagens; cada salão escolhe como o pedido entra:
--   'agendado'   = entra direto na agenda (padrão);
--   'aguardando' = entra marcado como "aguardando confirmação" (pedido_pendente) até o salão aceitar.
-- O horário fica reservado nos dois casos. Proteções no lugar do código: limites por celular e por aparelho
-- (o servidor também filtra robôs) e o salão pode recusar/cancelar o pedido.
--
-- * public.link_agendar: só o servidor do sistema chama (chave de serviço), nunca o navegador.
--   Confere de novo que o horário está livre (privado.horarios_livres) e grava cliente, agendamento e itens.
--   A trava do item 1 (trava_item_online) segura dois pedidos ao mesmo tempo.
-- * public.aceitar_pedido_online: o salão aceita o pedido que estava aguardando.

alter table public.configuracao_online
  add column pedido_entra text not null default 'agendado' check (pedido_entra in ('agendado', 'aguardando'));
comment on column public.configuracao_online.pedido_entra is 'Como o pedido do link entra: agendado (direto) ou aguardando (o salão aceita).';

alter table public.agendamentos
  add column pedido_pendente boolean not null default false,
  add column aceite_privacidade_em timestamptz;
comment on column public.agendamentos.pedido_pendente is 'Pedido do link aguardando o salão aceitar (o horário já fica reservado).';
comment on column public.agendamentos.aceite_privacidade_em is 'Quando a cliente aceitou o aviso de privacidade ao pedir pelo link (LGPD).';

-- Registro dos pedidos feitos pelo link, para os limites contra abuso. Telefone e aparelho só como hash.
create table public.pedidos_online (
  id              uuid primary key default gen_random_uuid(),
  salao_id        uuid not null references public.saloes (id),
  agendamento_id  uuid,
  telefone_hash   text not null,
  aparelho_hash   text not null,
  em              timestamptz not null default now(),
  foreign key (salao_id, agendamento_id) references public.agendamentos (salao_id, id) on delete set null (agendamento_id)
);
create index pedidos_online_telefone_idx on public.pedidos_online (salao_id, telefone_hash, em);
create index pedidos_online_aparelho_idx on public.pedidos_online (aparelho_hash, em);
comment on table public.pedidos_online is 'Pedidos feitos pelo link (só hashes), para limitar abuso. Ninguém lê direto.';
alter table public.pedidos_online enable row level security;
revoke all on public.pedidos_online from anon, authenticated;

create or replace function public.salvar_configuracao_online(p_salao_id uuid, p_config jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_atual public.configuracao_online;
  v_novo  public.configuracao_online;
  v_slug text := lower(trim(coalesce(p_config ->> 'slug', '')));
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o dono do salão altera o link de agendamento.' using errcode = '42501';
  end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) not between 3 and 60 then
    raise exception 'Endereço inválido. Use de 3 a 60 letras minúsculas, números e hífen (ex.: salao-da-maria).' using errcode = '22023';
  end if;

  -- Fila por endereço: dois salões pedindo o mesmo endereço ao mesmo tempo não passam juntos.
  perform pg_advisory_xact_lock(hashtextextended('slug-link:' || v_slug, 0));

  if exists (select 1 from public.configuracao_online c where c.slug = v_slug and c.salao_id <> p_salao_id)
     or exists (select 1 from public.configuracao_online_slugs_antigos a
                where a.slug = v_slug and a.salao_id <> p_salao_id and a.valido_ate > now()) then
    raise exception 'Este endereço já está em uso por outro salão. Escolha outro.' using errcode = '23505';
  end if;

  select * into v_atual from public.configuracao_online c where c.salao_id = p_salao_id for update;

  -- Endereço antigo reservado e expirado de outro salão: libera.
  delete from public.configuracao_online_slugs_antigos a where a.slug = v_slug and a.valido_ate <= now();
  -- O salão voltou a um endereço que já foi dele: deixa de ser "antigo".
  delete from public.configuracao_online_slugs_antigos a where a.slug = v_slug and a.salao_id = p_salao_id;

  if v_atual.salao_id is null then
    insert into public.configuracao_online (salao_id, slug) values (p_salao_id, v_slug);
  elsif v_atual.slug <> v_slug then
    insert into public.configuracao_online_slugs_antigos (slug, salao_id, valido_ate)
    values (v_atual.slug, p_salao_id, now() + interval '90 days')
    on conflict (slug) do update set salao_id = excluded.salao_id, valido_ate = excluded.valido_ate;
  end if;

  -- Valores novos: o que não veio no pedido continua como está.
  select * into v_novo from public.configuracao_online c where c.salao_id = p_salao_id;
  v_novo.slug               := v_slug;
  v_novo.ativo              := coalesce((p_config ->> 'ativo')::boolean, v_novo.ativo);
  v_novo.passo_grade_min    := coalesce((p_config ->> 'passo_grade_min')::integer, v_novo.passo_grade_min);
  v_novo.mostrar_preco      := coalesce((p_config ->> 'mostrar_preco')::boolean, v_novo.mostrar_preco);
  v_novo.agrupar_categoria  := coalesce((p_config ->> 'agrupar_categoria')::boolean, v_novo.agrupar_categoria);
  v_novo.antecedencia_min_h := coalesce((p_config ->> 'antecedencia_min_h')::integer, v_novo.antecedencia_min_h);
  v_novo.janela_max_dias    := coalesce((p_config ->> 'janela_max_dias')::integer, v_novo.janela_max_dias);
  v_novo.cancelamento_min_h := coalesce((p_config ->> 'cancelamento_min_h')::integer, v_novo.cancelamento_min_h);
  v_novo.pedido_entra       := coalesce(p_config ->> 'pedido_entra', v_novo.pedido_entra);
  -- Logomarca: só aceita arquivo dentro da pasta do próprio salão. "" apaga.
  if p_config ? 'logo_path' then
    if coalesce(p_config ->> 'logo_path', '') = '' then
      v_novo.logo_path := null;
    elsif (p_config ->> 'logo_path') ~ ('^' || p_salao_id::text || '/[A-Za-z0-9._-]+$') and (p_config ->> 'logo_path') !~ '\.\.' then
      v_novo.logo_path := p_config ->> 'logo_path';
    else
      raise exception 'Arquivo da logomarca inválido.' using errcode = '22023';
    end if;
  end if;

  -- Só grava (e só vai para o registro de atividades) se algo mudou.
  update public.configuracao_online c set
    slug = v_novo.slug, ativo = v_novo.ativo, passo_grade_min = v_novo.passo_grade_min,
    mostrar_preco = v_novo.mostrar_preco, agrupar_categoria = v_novo.agrupar_categoria,
    antecedencia_min_h = v_novo.antecedencia_min_h, janela_max_dias = v_novo.janela_max_dias,
    cancelamento_min_h = v_novo.cancelamento_min_h, logo_path = v_novo.logo_path, pedido_entra = v_novo.pedido_entra,
    atualizado_em = now()
  where c.salao_id = p_salao_id
    and (c.slug, c.ativo, c.passo_grade_min, c.mostrar_preco, c.agrupar_categoria, c.antecedencia_min_h,
         c.janela_max_dias, c.cancelamento_min_h, c.logo_path, c.pedido_entra)
        is distinct from
        (v_novo.slug, v_novo.ativo, v_novo.passo_grade_min, v_novo.mostrar_preco, v_novo.agrupar_categoria,
         v_novo.antecedencia_min_h, v_novo.janela_max_dias, v_novo.cancelamento_min_h, v_novo.logo_path, v_novo.pedido_entra);
exception
  when check_violation then
    raise exception 'Algum valor está fora do permitido. Confira e tente de novo.' using errcode = '22023';
  when invalid_text_representation then
    raise exception 'Algum valor está em formato inválido. Confira e tente de novo.' using errcode = '22023';
end;
$$;

create function privado.hash_texto(p text)
returns text
language sql immutable set search_path = ''
as $$ select encode(sha256(convert_to('kblo360:' || p, 'UTF8')), 'hex') $$;
revoke all on function privado.hash_texto(text) from public;

create function public.link_agendar(
  p_slug             text,
  p_servicos         uuid[],
  p_profissional_id  uuid,
  p_inicio           timestamptz,
  p_nome             text,
  p_telefone         text,
  p_aparelho         text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_salao     uuid := privado.salao_do_link(p_slug);
  v_cfg       public.configuracao_online;
  v_nome      text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  v_tel_hash  text;
  v_apa_hash  text;
  v_dia       date;
  v_cliente   uuid;
  v_ag        uuid;
  v_srv       record;
  v_pos       integer := 0;
  v_ini       timestamptz;
begin
  if v_salao is null then
    raise exception 'O agendamento online deste salão está fechado.' using errcode = '22023';
  end if;
  if char_length(v_nome) not between 2 and 120 then
    raise exception 'Informe seu nome.' using errcode = '22023';
  end if;
  if coalesce(p_telefone, '') !~ '^[0-9]{10,11}$' then
    raise exception 'Informe o celular com DDD.' using errcode = '22023';
  end if;
  if p_servicos is null or cardinality(p_servicos) not between 1 and 10
     or cardinality(p_servicos) <> (select count(distinct x) from unnest(p_servicos) x)
     or p_profissional_id is null or p_inicio is null or coalesce(p_aparelho, '') = '' then
    raise exception 'Pedido incompleto. Comece de novo.' using errcode = '22023';
  end if;

  select * into v_cfg from public.configuracao_online c where c.salao_id = v_salao;
  v_tel_hash := privado.hash_texto(v_salao::text || ':' || p_telefone);
  v_apa_hash := privado.hash_texto(p_aparelho);

  -- Fila por celular: dois pedidos iguais ao mesmo tempo não passam juntos pelos limites.
  perform pg_advisory_xact_lock(hashtextextended('pedido-online:' || v_tel_hash, 0));

  -- Limites contra abuso.
  if (select count(*) from public.pedidos_online p
      where p.salao_id = v_salao and p.telefone_hash = v_tel_hash and p.em > now() - interval '1 day') >= 5
     or (select count(*) from public.pedidos_online p
         where p.aparelho_hash = v_apa_hash and p.em > now() - interval '1 hour') >= 10 then
    raise exception 'Muitos pedidos seguidos. Tente mais tarde ou fale com o salão.' using errcode = '54000';
  end if;
  if (select count(*) from public.agendamentos a
      join public.clientes cl on cl.salao_id = a.salao_id and cl.id = a.cliente_id
      where a.salao_id = v_salao and a.origem = 'online' and cl.telefone = p_telefone
        and a.situacao not in ('cancelado', 'faltou', 'concluido')
        and exists (select 1 from public.agendamento_itens i where i.agendamento_id = a.id and i.inicio > now())) >= 3 then
    raise exception 'Este celular já tem 3 horários marcados pelo link. Para marcar mais, fale com o salão.' using errcode = '54000';
  end if;

  -- O horário precisa estar livre agora (com a mesma conta que mostrou a opção).
  v_dia := (p_inicio at time zone 'America/Sao_Paulo')::date;
  if not exists (select 1 from privado.horarios_livres(v_salao, p_servicos, v_dia, p_profissional_id) h
                 where h.profissional_id = p_profissional_id and h.inicio = p_inicio) then
    raise exception 'Este horário não está mais disponível. Escolha outro.' using errcode = '23P01';
  end if;

  -- Cliente: a ficha ativa com este celular; se não houver, uma ficha nova só com nome e celular (LGPD).
  select cl.id into v_cliente from public.clientes cl
  where cl.salao_id = v_salao and cl.telefone = p_telefone and cl.ativo
  order by cl.criado_em desc limit 1;
  if v_cliente is null then
    insert into public.clientes (salao_id, nome, telefone) values (v_salao, v_nome, p_telefone) returning id into v_cliente;
  end if;

  insert into public.agendamentos (salao_id, cliente_id, origem, pedido_pendente, aceite_privacidade_em)
  values (v_salao, v_cliente, 'online', v_cfg.pedido_entra = 'aguardando', now())
  returning id into v_ag;

  -- Serviços um depois do outro, com duração e preço próprios da profissional; o preparo ocupa a profissional.
  for v_srv in
    select x.id, coalesce(ps.duracao_min, s.duracao_min) as dur, s.duracao_preparo_min as prep,
           coalesce(ps.preco_centavos, s.preco_centavos) as preco
    from unnest(p_servicos) with ordinality x(id, ordem)
    join public.servicos s on s.salao_id = v_salao and s.id = x.id
    join public.profissional_servicos ps on ps.salao_id = v_salao and ps.profissional_id = p_profissional_id and ps.servico_id = x.id
    order by x.ordem
  loop
    v_ini := p_inicio + make_interval(mins => v_pos);
    insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
    values (v_salao, v_ag, v_srv.id, p_profissional_id, v_ini, v_ini + make_interval(mins => v_srv.dur + v_srv.prep), v_srv.preco);
    v_pos := v_pos + v_srv.dur + v_srv.prep;
  end loop;

  insert into public.pedidos_online (salao_id, agendamento_id, telefone_hash, aparelho_hash)
  values (v_salao, v_ag, v_tel_hash, v_apa_hash);

  return jsonb_build_object('agendamento_id', v_ag, 'pendente', v_cfg.pedido_entra = 'aguardando');
end;
$$;
revoke all on function public.link_agendar(text, uuid[], uuid, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.link_agendar(text, uuid[], uuid, timestamptz, text, text, text) to service_role;

-- O salão aceita o pedido que estava aguardando (quem pode mexer no agendamento).
create function public.aceitar_pedido_online(p_agendamento_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce(privado.pode_mexer_agendamento(p_agendamento_id), false) then
    raise exception 'Você não pode alterar este agendamento.' using errcode = '42501';
  end if;
  update public.agendamentos a set pedido_pendente = false, atualizado_em = now()
  where a.id = p_agendamento_id and a.pedido_pendente;
end;
$$;
revoke all on function public.aceitar_pedido_online(uuid) from public, anon;
grant execute on function public.aceitar_pedido_online(uuid) to authenticated;

-- Mudou a situação (confirmou, cancelou, chegou...): o pedido deixa de estar "aguardando".
create function privado.fim_do_pedido_pendente()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.pedido_pendente and new.situacao is distinct from old.situacao then
    new.pedido_pendente := false;
  end if;
  return new;
end;
$$;
create trigger fim_do_pedido_pendente
  before update of situacao on public.agendamentos
  for each row execute function privado.fim_do_pedido_pendente();
