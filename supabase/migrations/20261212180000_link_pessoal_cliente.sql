-- Agendamento online, item 7: link pessoal da cliente (ver, desmarcar e remarcar dentro do prazo).
-- Decisão da dona (12/12/2026): sem código obrigatório; no fim do pedido a cliente recebe um link pessoal
-- com validade. Ninguém vê agendamentos só digitando o telefone (seção 8 de docs/agendamento-online.md).
--
-- * O link leva um código secreto e longo (token). O banco guarda só o resumo (hash) dele, nunca o código.
--   Vale até um dia depois do fim do horário. Ao remarcar, o mesmo link passa para o horário novo.
-- * public.link_meu_horario(token): o que a cliente vê (salão, serviços, profissional, data, situação, prazo).
-- * public.link_cancelar(token, aparelho): desmarca, só até o prazo do salão (seção 11, teste 9).
-- * public.link_remarcar(token, profissional, início, aparelho): troca de data/profissional, mesmo prazo;
--   confere de novo que o horário novo está livre e segue a escolha do salão (direto ou aguardando).
-- * Tudo é chamado só pelo servidor do sistema (chave de serviço), nunca pelo navegador.
-- * Quem fez, quando e de onde: o registro de atividades (audit_log) guarda a mudança no agendamento;
--   pedidos_online guarda a ação com o resumo do celular e do aparelho.

alter table public.agendamentos
  add column link_token_hash text unique,
  add column link_valido_ate timestamptz,
  add constraint agendamentos_link_token_check check ((link_token_hash is null) = (link_valido_ate is null));
comment on column public.agendamentos.link_token_hash is 'Resumo (hash) do código do link pessoal da cliente. O código em si não é guardado.';
comment on column public.agendamentos.link_valido_ate is 'Até quando o link pessoal da cliente funciona.';

alter table public.pedidos_online
  add column acao text not null default 'agendar' check (acao in ('agendar', 'cancelar', 'remarcar'));
comment on column public.pedidos_online.acao is 'O que a cliente fez pelo link: agendar, cancelar ou remarcar.';

-- ---------------------------------------------------------------------------
-- Peças comuns
-- ---------------------------------------------------------------------------

-- Limites contra abuso (os mesmos do item 6). Chamar depois da fila por celular.
create function privado.conferir_limites_online(p_salao_id uuid, p_tel_hash text, p_apa_hash text, p_telefone text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.pedidos_online p
      where p.salao_id = p_salao_id and p.telefone_hash = p_tel_hash and p.acao <> 'cancelar'
        and p.em > now() - interval '1 day') >= 5
     or (select count(*) from public.pedidos_online p
         where p.aparelho_hash = p_apa_hash and p.acao <> 'cancelar' and p.em > now() - interval '1 hour') >= 10 then
    raise exception 'Muitos pedidos seguidos. Tente mais tarde ou fale com o salão.' using errcode = '54000';
  end if;
  if (select count(*) from public.agendamentos a
      join public.clientes cl on cl.salao_id = a.salao_id and cl.id = a.cliente_id
      where a.salao_id = p_salao_id and a.origem = 'online' and cl.telefone = p_telefone
        and a.situacao not in ('cancelado', 'faltou', 'concluido')
        and exists (select 1 from public.agendamento_itens i where i.agendamento_id = a.id and i.inicio > now())) >= 3 then
    raise exception 'Este celular já tem 3 horários marcados pelo link. Para marcar mais, fale com o salão.' using errcode = '54000';
  end if;
end;
$$;
revoke all on function privado.conferir_limites_online(uuid, text, text, text) from public;

-- Confere que o horário está livre e grava os serviços um depois do outro, com duração e preço
-- próprios da profissional (o preparo ocupa a profissional; a espera é preenchida pelo gatilho do item 2).
create function privado.gravar_itens_online(p_salao_id uuid, p_agendamento_id uuid, p_servicos uuid[], p_profissional_id uuid, p_inicio timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_srv record;
  v_pos integer := 0;
  v_ini timestamptz;
begin
  if not exists (select 1 from privado.horarios_livres(p_salao_id, p_servicos, (p_inicio at time zone 'America/Sao_Paulo')::date, p_profissional_id) h
                 where h.profissional_id = p_profissional_id and h.inicio = p_inicio) then
    raise exception 'Este horário não está mais disponível. Escolha outro.' using errcode = '23P01';
  end if;

  for v_srv in
    select x.id, coalesce(ps.duracao_min, s.duracao_min) as dur, s.duracao_preparo_min as prep,
           coalesce(ps.preco_centavos, s.preco_centavos) as preco
    from unnest(p_servicos) with ordinality x(id, ordem)
    join public.servicos s on s.salao_id = p_salao_id and s.id = x.id
    join public.profissional_servicos ps on ps.salao_id = p_salao_id and ps.profissional_id = p_profissional_id and ps.servico_id = x.id
    order by x.ordem
  loop
    v_ini := p_inicio + make_interval(mins => v_pos);
    insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
    values (p_salao_id, p_agendamento_id, v_srv.id, p_profissional_id, v_ini, v_ini + make_interval(mins => v_srv.dur + v_srv.prep), v_srv.preco);
    v_pos := v_pos + v_srv.dur + v_srv.prep;
  end loop;
end;
$$;
revoke all on function privado.gravar_itens_online(uuid, uuid, uuid[], uuid, timestamptz) from public;

-- Código novo do link pessoal (dois identificadores aleatórios: 244 bits de sorte, impossível de adivinhar).
create function privado.novo_token_link()
returns text
language sql volatile set search_path = ''
as $$ select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') $$;
revoke all on function privado.novo_token_link() from public;

-- Agendamento do link pessoal, se o código for válido e não tiver vencido.
create function privado.agendamento_do_token(p_token text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select a.id from public.agendamentos a
  where coalesce(p_token, '') ~ '^[0-9a-f]{64}$'
    and a.link_token_hash = privado.hash_texto('link:' || p_token)
    and a.link_valido_ate > now();
$$;
revoke all on function privado.agendamento_do_token(text) from public;

-- A cliente só desmarca ou remarca pelo link antes do prazo do salão (seção 11, teste 9).
create function privado.conferir_prazo_cliente(p_agendamento_id uuid)
returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_situacao public.situacao_agendamento;
  v_inicio   timestamptz;
  v_prazo    integer;
begin
  select a.situacao, (select min(i.inicio) from public.agendamento_itens i where i.agendamento_id = a.id),
         coalesce(c.cancelamento_min_h, 24)
    into v_situacao, v_inicio, v_prazo
  from public.agendamentos a
  left join public.configuracao_online c on c.salao_id = a.salao_id
  where a.id = p_agendamento_id;

  if v_situacao not in ('agendado', 'confirmado') then
    raise exception 'Este horário não pode mais ser alterado pelo link. Fale com o salão.' using errcode = '22023';
  end if;
  if v_inicio is null or now() > v_inicio - make_interval(hours => v_prazo) then
    raise exception 'Fora do prazo: pelo link, só dá para desmarcar ou remarcar até % antes do horário. Fale com o salão.',
      case when v_prazo = 1 then '1 hora' else v_prazo || ' horas' end
      using errcode = '22023';
  end if;
end;
$$;
revoke all on function privado.conferir_prazo_cliente(uuid) from public;

-- ---------------------------------------------------------------------------
-- Pedido pelo link (item 6), agora devolvendo também o código do link pessoal
-- ---------------------------------------------------------------------------
create or replace function public.link_agendar(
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
  v_cliente   uuid;
  v_ag        uuid;
  v_token     text := privado.novo_token_link();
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
  perform privado.conferir_limites_online(v_salao, v_tel_hash, v_apa_hash, p_telefone);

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

  perform privado.gravar_itens_online(v_salao, v_ag, p_servicos, p_profissional_id, p_inicio);

  update public.agendamentos a set
    link_token_hash = privado.hash_texto('link:' || v_token),
    link_valido_ate = (select max(i.fim) from public.agendamento_itens i where i.agendamento_id = v_ag) + interval '1 day'
  where a.id = v_ag;

  insert into public.pedidos_online (salao_id, agendamento_id, telefone_hash, aparelho_hash, acao)
  values (v_salao, v_ag, v_tel_hash, v_apa_hash, 'agendar');

  return jsonb_build_object('agendamento_id', v_ag, 'pendente', v_cfg.pedido_entra = 'aguardando', 'token', v_token);
end;
$$;
revoke all on function public.link_agendar(text, uuid[], uuid, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.link_agendar(text, uuid[], uuid, timestamptz, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- O que a cliente vê no link pessoal
-- ---------------------------------------------------------------------------
create function public.link_meu_horario(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ag      public.agendamentos;
  v_cfg     public.configuracao_online;
  v_salao   public.saloes;
  v_inicio  timestamptz;
  v_fim     timestamptz;
  v_prazo   integer;
begin
  select a.* into v_ag from public.agendamentos a where a.id = privado.agendamento_do_token(p_token);
  if v_ag.id is null then
    return jsonb_build_object('situacao', 'invalido');
  end if;
  select c.* into v_cfg from public.configuracao_online c where c.salao_id = v_ag.salao_id;
  select s.* into v_salao from public.saloes s where s.id = v_ag.salao_id;
  select min(i.inicio), max(i.fim) into v_inicio, v_fim from public.agendamento_itens i where i.agendamento_id = v_ag.id;
  v_prazo := coalesce(v_cfg.cancelamento_min_h, 24);

  return jsonb_build_object(
    'situacao', 'ok',
    'salao', v_salao.nome,
    'logo_path', v_cfg.logo_path,
    'slug', v_cfg.slug,
    'link_ativo', coalesce(v_cfg.ativo, false) and v_salao.status = 'ativo',
    'estado', v_ag.situacao,
    'pendente', v_ag.pedido_pendente,
    'inicio', v_inicio,
    'fim', v_fim,
    'cancelamento_min_h', v_prazo,
    'limite', v_inicio - make_interval(hours => v_prazo),
    'pode_alterar', v_ag.situacao in ('agendado', 'confirmado') and now() <= v_inicio - make_interval(hours => v_prazo),
    'mostrar_preco', coalesce(v_cfg.mostrar_preco, false),
    'total_centavos', case when v_cfg.mostrar_preco then
      (select sum(i.preco_centavos) from public.agendamento_itens i where i.agendamento_id = v_ag.id) end,
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object(
               'servico_id', i.servico_id,
               'servico', s.nome,
               'profissional_id', i.profissional_id,
               'profissional', p.nome,
               'inicio', i.inicio,
               'fim', i.fim)
             order by i.inicio)
      from public.agendamento_itens i
      join public.servicos s on s.salao_id = i.salao_id and s.id = i.servico_id
      join public.profissionais p on p.salao_id = i.salao_id and p.id = i.profissional_id
      where i.agendamento_id = v_ag.id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.link_meu_horario(text) from public, anon, authenticated;
grant execute on function public.link_meu_horario(text) to service_role;

-- ---------------------------------------------------------------------------
-- Desmarcar pelo link
-- ---------------------------------------------------------------------------
create function public.link_cancelar(p_token text, p_aparelho text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ag  public.agendamentos;
  v_tel text;
begin
  select a.* into v_ag from public.agendamentos a where a.id = privado.agendamento_do_token(p_token) for update;
  if v_ag.id is null then
    raise exception 'Este link não vale mais. Fale com o salão.' using errcode = '22023';
  end if;
  if coalesce(p_aparelho, '') = '' then
    raise exception 'Pedido incompleto. Tente de novo.' using errcode = '22023';
  end if;
  perform privado.conferir_prazo_cliente(v_ag.id);

  update public.agendamentos a set
    situacao = 'cancelado', motivo_cancelamento = 'cliente_desmarcou', cancelado_em = now()
  where a.id = v_ag.id;

  select cl.telefone into v_tel from public.clientes cl where cl.salao_id = v_ag.salao_id and cl.id = v_ag.cliente_id;
  insert into public.pedidos_online (salao_id, agendamento_id, telefone_hash, aparelho_hash, acao)
  values (v_ag.salao_id, v_ag.id, privado.hash_texto(v_ag.salao_id::text || ':' || coalesce(v_tel, '')), privado.hash_texto(p_aparelho), 'cancelar');
end;
$$;
revoke all on function public.link_cancelar(text, text) from public, anon, authenticated;
grant execute on function public.link_cancelar(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Remarcar pelo link: o horário antigo é desmarcado e um novo é gravado com os mesmos serviços.
-- Se o novo não estiver livre, nada muda (tudo volta atrás).
-- ---------------------------------------------------------------------------
create function public.link_remarcar(p_token text, p_profissional_id uuid, p_inicio timestamptz, p_aparelho text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ag       public.agendamentos;
  v_cfg      public.configuracao_online;
  v_tel      text;
  v_tel_hash text;
  v_apa_hash text;
  v_servicos uuid[];
  v_novo     uuid;
  v_hash     text;
begin
  select a.* into v_ag from public.agendamentos a where a.id = privado.agendamento_do_token(p_token) for update;
  if v_ag.id is null then
    raise exception 'Este link não vale mais. Fale com o salão.' using errcode = '22023';
  end if;
  if p_profissional_id is null or p_inicio is null or coalesce(p_aparelho, '') = '' then
    raise exception 'Pedido incompleto. Comece de novo.' using errcode = '22023';
  end if;
  if privado.salao_do_link(coalesce((select c.slug from public.configuracao_online c where c.salao_id = v_ag.salao_id), '')) is null then
    raise exception 'O agendamento online deste salão está fechado. Fale com o salão para remarcar.' using errcode = '22023';
  end if;
  perform privado.conferir_prazo_cliente(v_ag.id);

  select * into v_cfg from public.configuracao_online c where c.salao_id = v_ag.salao_id;
  select cl.telefone into v_tel from public.clientes cl where cl.salao_id = v_ag.salao_id and cl.id = v_ag.cliente_id;
  v_tel_hash := privado.hash_texto(v_ag.salao_id::text || ':' || coalesce(v_tel, ''));
  v_apa_hash := privado.hash_texto(p_aparelho);
  select array_agg(i.servico_id order by i.inicio) into v_servicos from public.agendamento_itens i where i.agendamento_id = v_ag.id;

  perform pg_advisory_xact_lock(hashtextextended('pedido-online:' || v_tel_hash, 0));

  -- Desmarca o antigo (libera o horário) e tira dele o link.
  v_hash := v_ag.link_token_hash;
  update public.agendamentos a set
    situacao = 'cancelado', motivo_cancelamento = 'cliente_desmarcou', cancelado_em = now(),
    link_token_hash = null, link_valido_ate = null
  where a.id = v_ag.id;

  perform privado.conferir_limites_online(v_ag.salao_id, v_tel_hash, v_apa_hash, coalesce(v_tel, ''));

  insert into public.agendamentos (salao_id, cliente_id, origem, pedido_pendente, aceite_privacidade_em)
  values (v_ag.salao_id, v_ag.cliente_id, 'online', v_cfg.pedido_entra = 'aguardando', v_ag.aceite_privacidade_em)
  returning id into v_novo;

  perform privado.gravar_itens_online(v_ag.salao_id, v_novo, v_servicos, p_profissional_id, p_inicio);

  -- O mesmo link passa a mostrar o horário novo.
  update public.agendamentos a set
    link_token_hash = v_hash,
    link_valido_ate = (select max(i.fim) from public.agendamento_itens i where i.agendamento_id = v_novo) + interval '1 day'
  where a.id = v_novo;

  insert into public.pedidos_online (salao_id, agendamento_id, telefone_hash, aparelho_hash, acao)
  values (v_ag.salao_id, v_novo, v_tel_hash, v_apa_hash, 'remarcar');

  return jsonb_build_object('agendamento_id', v_novo, 'pendente', v_cfg.pedido_entra = 'aguardando');
end;
$$;
revoke all on function public.link_remarcar(text, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.link_remarcar(text, uuid, timestamptz, text) to service_role;
