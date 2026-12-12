-- Agendamento online, item 8 (parte 1): mensagem pronta pelo WhatsApp do salão (manual e grátis).
-- Decisões da dona (12/12/2026):
--   * o código do link pessoal fica guardado numa tabela protegida, para o salão reenviar o MESMO link;
--   * qualquer horário (do link ou marcado pela equipe) pode levar o link pessoal na mensagem;
--   * envio automático pela Meta fica para uma próxima etapa.
--
-- * public.links_pessoais: código do link de cada agendamento. Ninguém lê direto (nem a equipe, nem visitante);
--   só as funções abaixo, que conferem quem pede.
-- * public.mensagem_do_agendamento(id): para dono e recepção (quem vê o celular da cliente). Devolve o que a
--   mensagem precisa e o código do link (cria um, se o horário ainda não tiver). Atualiza a validade do link
--   se a equipe mudou o horário.

create table public.links_pessoais (
  agendamento_id  uuid primary key,
  salao_id        uuid not null references public.saloes (id),
  token           text not null unique check (token ~ '^[0-9a-f]{64}$'),
  criado_em       timestamptz not null default now(),
  foreign key (salao_id, agendamento_id) references public.agendamentos (salao_id, id) on delete cascade
);
comment on table public.links_pessoais is 'Código do link pessoal da cliente, para o salão reenviar. Só funções do sistema leem.';
alter table public.links_pessoais enable row level security;
revoke all on public.links_pessoais from anon, authenticated;

-- Pedido pelo link: guarda também o código (mesmo corpo do item 7, mais a linha de links_pessoais).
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

  perform pg_advisory_xact_lock(hashtextextended('pedido-online:' || v_tel_hash, 0));
  perform privado.conferir_limites_online(v_salao, v_tel_hash, v_apa_hash, p_telefone);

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
  insert into public.links_pessoais (agendamento_id, salao_id, token) values (v_ag, v_salao, v_token);

  insert into public.pedidos_online (salao_id, agendamento_id, telefone_hash, aparelho_hash, acao)
  values (v_salao, v_ag, v_tel_hash, v_apa_hash, 'agendar');

  return jsonb_build_object('agendamento_id', v_ag, 'pendente', v_cfg.pedido_entra = 'aguardando', 'token', v_token);
end;
$$;
revoke all on function public.link_agendar(text, uuid[], uuid, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.link_agendar(text, uuid[], uuid, timestamptz, text, text, text) to service_role;

-- Remarcar pelo link (mesmo corpo do item 7): o código guardado também passa para o horário novo.
create or replace function public.link_remarcar(p_token text, p_profissional_id uuid, p_inicio timestamptz, p_aparelho text)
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

  update public.links_pessoais l set agendamento_id = v_novo where l.agendamento_id = v_ag.id;

  insert into public.pedidos_online (salao_id, agendamento_id, telefone_hash, aparelho_hash, acao)
  values (v_ag.salao_id, v_novo, v_tel_hash, v_apa_hash, 'remarcar');

  return jsonb_build_object('agendamento_id', v_novo, 'pendente', v_cfg.pedido_entra = 'aguardando');
end;
$$;
revoke all on function public.link_remarcar(text, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.link_remarcar(text, uuid, timestamptz, text) to service_role;

-- ---------------------------------------------------------------------------
-- Dados da mensagem pronta (dono e recepção)
-- ---------------------------------------------------------------------------
create function public.mensagem_do_agendamento(p_agendamento_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ag     public.agendamentos;
  v_cfg    public.configuracao_online;
  v_token  text;
  v_fim    timestamptz;
  v_ativo  boolean;
begin
  select a.* into v_ag from public.agendamentos a where a.id = p_agendamento_id for update;
  if v_ag.id is null or privado.perfil_no_salao(v_ag.salao_id) is null
     or privado.perfil_no_salao(v_ag.salao_id) not in ('dono', 'recepcao') then
    raise exception 'Só o dono e a recepção enviam mensagens para a cliente.' using errcode = '42501';
  end if;
  select c.* into v_cfg from public.configuracao_online c where c.salao_id = v_ag.salao_id;
  select max(i.fim) into v_fim from public.agendamento_itens i where i.agendamento_id = v_ag.id;
  v_ativo := v_ag.situacao in ('agendado', 'confirmado') and v_fim > now();

  -- Link pessoal: só para horário que ainda vai acontecer. Usa o código guardado; se não houver, cria.
  if v_ativo then
    select l.token into v_token from public.links_pessoais l where l.agendamento_id = v_ag.id;
    if v_token is null then
      v_token := privado.novo_token_link();
      insert into public.links_pessoais (agendamento_id, salao_id, token) values (v_ag.id, v_ag.salao_id, v_token);
    end if;
    -- Validade acompanha o horário (a equipe pode ter remarcado).
    update public.agendamentos a set
      link_token_hash = privado.hash_texto('link:' || v_token),
      link_valido_ate = v_fim + interval '1 day'
    where a.id = v_ag.id
      and (a.link_token_hash, a.link_valido_ate) is distinct from (privado.hash_texto('link:' || v_token), v_fim + interval '1 day');
  end if;

  return jsonb_build_object(
    'salao', (select s.nome from public.saloes s where s.id = v_ag.salao_id),
    'cliente', (select cl.nome from public.clientes cl where cl.salao_id = v_ag.salao_id and cl.id = v_ag.cliente_id),
    'telefone', (select cl.telefone from public.clientes cl where cl.salao_id = v_ag.salao_id and cl.id = v_ag.cliente_id),
    'situacao', v_ag.situacao,
    'pendente', v_ag.pedido_pendente,
    'cancelamento_min_h', coalesce(v_cfg.cancelamento_min_h, 24),
    'token', v_token,
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object('servico', s.nome, 'profissional', p.nome, 'inicio', i.inicio, 'fim', i.fim) order by i.inicio)
      from public.agendamento_itens i
      join public.servicos s on s.salao_id = i.salao_id and s.id = i.servico_id
      join public.profissionais p on p.salao_id = i.salao_id and p.id = i.profissional_id
      where i.agendamento_id = v_ag.id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.mensagem_do_agendamento(uuid) from public, anon;
grant execute on function public.mensagem_do_agendamento(uuid) to authenticated;

comment on column public.agendamentos.link_token_hash is 'Resumo (hash) do código do link pessoal da cliente, usado para achar o horário. O código fica em links_pessoais (protegida).';
