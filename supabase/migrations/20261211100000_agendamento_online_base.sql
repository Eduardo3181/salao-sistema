-- Agendamento online, item 1 da seção 13 de docs/agendamento-online.md (11/12/2026):
-- modelo de dados e trava contra horário duplicado.
--
-- Em vez de criar tabelas repetidas, completa as que já existem:
--   agendamentos           + origem ('interno' ou 'online')
--   agendamento_itens      + espera_inicio/espera_fim (trecho em que a profissional fica livre)
--   servicos               + duracao_espera_min e duracao_preparo_min (duracao_min = duração ativa)
--   profissionais          + mostrar_no_link
--   horarios_funcionamento + almoco_inicio/almoco_fim
-- Novas: profissional_servicos, configuracao_online, configuracao_online_slugs_antigos, codigos_verificacao.
--
-- Trava (decisão da dona, 11/12/2026: manter o encaixe na agenda da equipe):
--   um item de agendamento ONLINE nunca é gravado em cima de horário ocupado da profissional
--   (outro agendamento ativo ou bloqueio). A trava fica no banco, num gatilho que primeiro
--   "segura a vez" da profissional (pg_advisory_xact_lock): dois pedidos ao mesmo tempo para a
--   mesma profissional entram em fila, e o segundo já enxerga o primeiro gravado.
--   A agenda da equipe continua podendo fazer encaixe, inclusive em cima de um horário online.

-- ---------------------------------------------------------------------------
-- Colunas novas nas tabelas que já existem
-- ---------------------------------------------------------------------------
alter table public.agendamentos
  add column origem text not null default 'interno' check (origem in ('interno', 'online'));
comment on column public.agendamentos.origem is 'interno = marcado pela equipe; online = marcado pela cliente no link do salão.';

alter table public.agendamento_itens
  add column espera_inicio timestamptz,
  add column espera_fim    timestamptz,
  add constraint agendamento_itens_espera_valida check (
    (espera_inicio is null and espera_fim is null)
    or (espera_inicio > inicio and espera_fim > espera_inicio and espera_fim <= fim));
comment on column public.agendamento_itens.espera_inicio is 'Trecho de espera (produto agindo): a profissional fica livre entre espera_inicio e espera_fim.';

alter table public.servicos
  add column duracao_espera_min  integer not null default 0 check (duracao_espera_min between 0 and 480),
  add column duracao_preparo_min integer not null default 0 check (duracao_preparo_min between 0 and 120);
comment on column public.servicos.duracao_min is 'Duração ativa (a profissional fica ocupada), em minutos.';
comment on column public.servicos.duracao_espera_min is 'Espera (produto agindo): a profissional pode atender outra cliente. 0 = sem espera.';
comment on column public.servicos.duracao_preparo_min is 'Preparo/limpeza depois do serviço: ocupa a profissional. 0 = sem preparo.';

alter table public.profissionais
  add column mostrar_no_link boolean not null default true;
comment on column public.profissionais.mostrar_no_link is 'Desligado: não aparece no link público, mas continua na agenda interna. Assistentes nunca aparecem.';

alter table public.horarios_funcionamento
  add column almoco_inicio time,
  add column almoco_fim    time,
  add constraint horarios_almoco_valido check (
    (almoco_inicio is null and almoco_fim is null)
    or (almoco_inicio >= abre and almoco_fim > almoco_inicio and almoco_fim <= fecha
        and extract(minute from almoco_inicio)::int % 5 = 0 and extract(minute from almoco_fim)::int % 5 = 0));

-- ---------------------------------------------------------------------------
-- Serviços que cada profissional faz (com duração e preço próprios, se houver)
-- ---------------------------------------------------------------------------
create table public.profissional_servicos (
  salao_id         uuid not null references public.saloes (id),
  profissional_id  uuid not null,
  servico_id       uuid not null,
  duracao_min      integer check (duracao_min is null or duracao_min between 5 and 720),            -- nulo = a do serviço
  preco_centavos   bigint check (preco_centavos is null or preco_centavos between 0 and 100000000), -- nulo = o do serviço
  criado_em        timestamptz not null default now(),
  primary key (salao_id, profissional_id, servico_id),
  foreign key (salao_id, profissional_id) references public.profissionais (salao_id, id),
  foreign key (salao_id, servico_id) references public.servicos (salao_id, id)
);
create index profissional_servicos_servico_idx on public.profissional_servicos (salao_id, servico_id);
comment on table public.profissional_servicos is 'Quais serviços cada profissional faz; duração e preço próprios (nulo = padrão do serviço).';

alter table public.profissional_servicos enable row level security;
revoke all on public.profissional_servicos from anon, authenticated;
grant select on public.profissional_servicos to authenticated;
create policy "equipe vê quem faz cada serviço" on public.profissional_servicos
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario()));

create trigger auditar_profissional_servicos
  after insert or update or delete on public.profissional_servicos
  for each row execute function privado.auditar('salao_id');

-- ---------------------------------------------------------------------------
-- Configuração do link público
-- ---------------------------------------------------------------------------
create table public.configuracao_online (
  salao_id            uuid primary key references public.saloes (id),
  slug                text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 60),
  ativo               boolean not null default false,
  logo_path           text check (logo_path is null or char_length(logo_path) <= 300),
  passo_grade_min     integer not null default 30
                        check (passo_grade_min in (10, 15, 20, 30, 40, 45, 50, 60, 90, 120, 150, 180, 210, 240)),
  mostrar_preco       boolean not null default true,
  agrupar_categoria   boolean not null default true,
  antecedencia_min_h  integer not null default 2 check (antecedencia_min_h between 0 and 168),
  janela_max_dias     integer not null default 60 check (janela_max_dias between 1 and 365),
  cancelamento_min_h  integer not null default 24 check (cancelamento_min_h between 0 and 168),
  atualizado_em       timestamptz not null default now()
);
create unique index configuracao_online_slug_unico on public.configuracao_online (slug);
comment on table public.configuracao_online is 'Link público de agendamento do salão. Começa desligado.';

-- Endereço antigo continua levando ao salão por um tempo depois de trocado.
create table public.configuracao_online_slugs_antigos (
  slug        text primary key,
  salao_id    uuid not null references public.saloes (id),
  valido_ate  timestamptz not null
);
create index configuracao_online_slugs_antigos_salao_idx on public.configuracao_online_slugs_antigos (salao_id);
comment on table public.configuracao_online_slugs_antigos is 'Endereços antigos do link, que redirecionam até valido_ate.';

alter table public.configuracao_online enable row level security;
revoke all on public.configuracao_online from anon, authenticated;
grant select on public.configuracao_online to authenticated;
create policy "equipe vê a configuração do link" on public.configuracao_online
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario()));

alter table public.configuracao_online_slugs_antigos enable row level security;
revoke all on public.configuracao_online_slugs_antigos from anon, authenticated;
grant select on public.configuracao_online_slugs_antigos to authenticated;
create policy "dono vê os endereços antigos" on public.configuracao_online_slugs_antigos
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario())
         and coalesce(privado.perfil_no_salao(salao_id) = 'dono', false));

create trigger auditar_configuracao_online
  after insert or update on public.configuracao_online
  for each row execute function privado.auditar('salao_id');

-- ---------------------------------------------------------------------------
-- Códigos de verificação do celular (só funções do banco mexem; ninguém lê direto)
-- ---------------------------------------------------------------------------
create table public.codigos_verificacao (
  id             uuid primary key default gen_random_uuid(),
  salao_id       uuid not null references public.saloes (id),
  telefone_hash  text not null,
  codigo_hash    text not null,
  finalidade     text not null check (finalidade in ('agendar', 'ver_agendamentos')),
  expira_em      timestamptz not null,
  tentativas     integer not null default 0 check (tentativas between 0 and 10),
  bloqueado_ate  timestamptz,
  usado_em       timestamptz,
  criado_em      timestamptz not null default now(),
  check (expira_em > criado_em and expira_em <= criado_em + interval '30 minutes')
);
create index codigos_verificacao_telefone_idx on public.codigos_verificacao (salao_id, telefone_hash, criado_em desc);
comment on table public.codigos_verificacao is 'Códigos de 6 dígitos enviados ao celular. Telefone e código guardados só como hash.';

alter table public.codigos_verificacao enable row level security;
revoke all on public.codigos_verificacao from anon, authenticated;
-- sem política: nenhuma pessoa logada nem visitante lê ou grava direto.

-- ---------------------------------------------------------------------------
-- Trava contra horário duplicado no agendamento online
-- ---------------------------------------------------------------------------
-- Trecho em que o item ocupa a profissional: do início ao fim, menos a espera.
create function privado.ocupacao_item(p_inicio timestamptz, p_fim timestamptz, p_espera_inicio timestamptz, p_espera_fim timestamptz)
returns tstzmultirange
language sql immutable set search_path = ''
as $$
  select case
    when p_espera_inicio is null then tstzmultirange(tstzrange(p_inicio, p_fim))
    else tstzmultirange(tstzrange(p_inicio, p_fim)) - tstzmultirange(tstzrange(p_espera_inicio, p_espera_fim))
  end;
$$;
revoke all on function privado.ocupacao_item(timestamptz, timestamptz, timestamptz, timestamptz) from public;

-- Confere se um item ONLINE cabe livre. Chamado pelos gatilhos abaixo.
create function privado.conferir_item_online(p_item public.agendamento_itens)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ocupa tstzmultirange := privado.ocupacao_item(p_item.inicio, p_item.fim, p_item.espera_inicio, p_item.espera_fim);
begin
  -- Fila por profissional: o segundo pedido espera o primeiro terminar e já o enxerga gravado.
  perform pg_advisory_xact_lock(hashtextextended('agenda-profissional:' || p_item.profissional_id::text, 0));

  if exists (
    select 1
    from public.agendamento_itens o
    join public.agendamentos a on a.id = o.agendamento_id and a.salao_id = o.salao_id
    where o.salao_id = p_item.salao_id
      and o.profissional_id = p_item.profissional_id
      and o.agendamento_id <> p_item.agendamento_id
      and a.situacao not in ('cancelado', 'faltou')
      and o.inicio < p_item.fim and o.fim > p_item.inicio
      and privado.ocupacao_item(o.inicio, o.fim, o.espera_inicio, o.espera_fim) && v_ocupa
  ) then
    raise exception 'Este horário acabou de ser ocupado. Escolha outro.' using errcode = '23P01';
  end if;

  if exists (
    select 1 from public.bloqueios b
    where b.salao_id = p_item.salao_id
      and (b.profissional_id is null or b.profissional_id = p_item.profissional_id)
      and tstzmultirange(tstzrange(b.inicio, b.fim)) && v_ocupa
  ) then
    raise exception 'Este horário não está disponível. Escolha outro.' using errcode = '23P01';
  end if;
end;
$$;
revoke all on function privado.conferir_item_online(public.agendamento_itens) from public;

create function privado.trava_item_online()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.agendamentos a
             where a.id = new.agendamento_id and a.origem = 'online' and a.situacao not in ('cancelado', 'faltou')) then
    perform privado.conferir_item_online(new);
  end if;
  return new;
end;
$$;
revoke all on function privado.trava_item_online() from public;

create trigger trava_item_online
  before insert or update of inicio, fim, espera_inicio, espera_fim, profissional_id on public.agendamento_itens
  for each row execute function privado.trava_item_online();

-- Agendamento online cancelado (ou falta) que volta a valer: confere de novo os itens.
create function privado.trava_agendamento_online_reativado()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_item public.agendamento_itens;
begin
  if new.origem = 'online' and old.situacao in ('cancelado', 'faltou') and new.situacao not in ('cancelado', 'faltou') then
    for v_item in select * from public.agendamento_itens where agendamento_id = new.id loop
      perform privado.conferir_item_online(v_item);
    end loop;
  end if;
  return new;
end;
$$;
revoke all on function privado.trava_agendamento_online_reativado() from public;

create trigger trava_agendamento_online_reativado
  after update of situacao on public.agendamentos
  for each row execute function privado.trava_agendamento_online_reativado();

-- A origem não muda depois de gravada (um agendamento interno não "vira" online, nem o contrário).
create function privado.origem_fixa()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.origem is distinct from old.origem then
    raise exception 'A origem do agendamento não pode ser trocada.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function privado.origem_fixa() from public;

create trigger origem_fixa
  before update of origem on public.agendamentos
  for each row execute function privado.origem_fixa();
