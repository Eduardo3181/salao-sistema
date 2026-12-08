-- Ficha da cliente (pedido da dona, 08/12/2026): anotações, crédito/débito e histórico.
-- Decisões da dona:
--  * Anotações (cor, fórmula, procedimentos): só o dono e os profissionais veem e escrevem
--    (recepção e assistentes não). O dono edita e apaga qualquer uma; o profissional, as próprias.
--    O histórico (audit_log) guarda só que houve a anotação, nunca o texto (LGPD: pode ter dado de saúde).
--  * Crédito/débito: lançamentos feitos por dono ou recepção, com "de onde vem" o valor, mais as comandas
--    de dias anteriores ainda abertas. É só controle: não entra na comanda, no caixa nem no relatório.
--    Dono, recepção e profissionais veem.
--  * Histórico de atendimentos: serviços e produtos das comandas, com valores; dono, recepção e profissionais.
-- Apagar os dados da cliente (LGPD) apaga as anotações e a origem dos lançamentos (os valores ficam).
-- Valores em centavos (bigint). Gravação só pelas portas (funções) abaixo.

-- ---------------------------------------------------------------------------
-- Anotações
-- ---------------------------------------------------------------------------
create table public.clientes_anotacoes (
  id                     uuid primary key default gen_random_uuid(),
  salao_id               uuid not null references public.saloes (id),
  cliente_id             uuid not null,
  texto                  text not null check (char_length(btrim(texto)) between 1 and 2000),
  autor_id               uuid default auth.uid(),
  autor_profissional_id  uuid,
  criado_em              timestamptz not null default now(),
  editado_em             timestamptz,
  unique (salao_id, id),
  foreign key (salao_id, cliente_id) references public.clientes (salao_id, id),
  foreign key (salao_id, autor_profissional_id) references public.profissionais (salao_id, id)
);
create index clientes_anotacoes_cliente_idx on public.clientes_anotacoes (salao_id, cliente_id, criado_em desc);
comment on table public.clientes_anotacoes is 'Anotações da equipe sobre a cliente (cor, fórmula, procedimentos). Dono e profissionais. Sem texto no histórico.';

-- Histórico sem o texto: só quem, quando e de qual cliente.
create function privado.auditar_anotacao_cliente()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (
    (v_linha ->> 'salao_id')::uuid, auth.uid(), lower(tg_op), tg_table_name, (v_linha ->> 'id')::uuid,
    case when tg_op <> 'INSERT' then jsonb_build_object('cliente_id', v_linha -> 'cliente_id') end,
    case when tg_op <> 'DELETE' then jsonb_build_object('cliente_id', v_linha -> 'cliente_id') end);
  return null;
end;
$$;
revoke all on function privado.auditar_anotacao_cliente() from public;
create trigger auditar_clientes_anotacoes after insert or update or delete on public.clientes_anotacoes
  for each row execute function privado.auditar_anotacao_cliente();

alter table public.clientes_anotacoes enable row level security;
revoke all on public.clientes_anotacoes from anon, authenticated;
grant select on public.clientes_anotacoes to authenticated;
create policy "dono e profissionais veem as anotações" on public.clientes_anotacoes
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario())
         and coalesce(privado.perfil_no_salao(salao_id) in ('dono', 'profissional'), false));

create function privado.pode_anotar(p_salao_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(privado.perfil_no_salao(p_salao_id) in ('dono', 'profissional'), false);
$$;
revoke all on function privado.pode_anotar(uuid) from public;

create function public.anotar_cliente(p_cliente_id uuid, p_texto text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_cli public.clientes;
  v_id  uuid;
begin
  select * into v_cli from public.clientes where id = p_cliente_id;
  if v_cli.id is null or not privado.pode_anotar(v_cli.salao_id) then
    raise exception 'Só o dono e os profissionais escrevem anotações.' using errcode = '42501';
  end if;
  if v_cli.removido_em is not null then
    raise exception 'Os dados desta cliente foram apagados a pedido dela.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_texto, ''))) not between 1 and 2000 then
    raise exception 'Escreva a anotação (até 2000 letras).' using errcode = '22023';
  end if;
  insert into public.clientes_anotacoes (salao_id, cliente_id, texto, autor_profissional_id)
  values (v_cli.salao_id, v_cli.id, btrim(p_texto), privado.meu_profissional_id(v_cli.salao_id))
  returning id into v_id;
  return v_id;
end;
$$;

-- Dono mexe em qualquer anotação; profissional, só nas que escreveu.
create function privado.anotacao_editavel(p_anotacao_id uuid)
returns public.clientes_anotacoes
language plpgsql security definer set search_path = ''
as $$
declare
  v public.clientes_anotacoes;
  v_perfil text;
begin
  select * into v from public.clientes_anotacoes where id = p_anotacao_id for update;
  v_perfil := case when v.id is not null then privado.perfil_no_salao(v.salao_id) end;
  if v.id is null or not coalesce(v_perfil = 'dono' or (v_perfil = 'profissional' and v.autor_id = auth.uid()), false) then
    raise exception 'Só o dono ou quem escreveu pode mudar esta anotação.' using errcode = '42501';
  end if;
  return v;
end;
$$;
revoke all on function privado.anotacao_editavel(uuid) from public;

create function public.editar_anotacao_cliente(p_anotacao_id uuid, p_texto text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.clientes_anotacoes := privado.anotacao_editavel(p_anotacao_id);
begin
  if char_length(btrim(coalesce(p_texto, ''))) not between 1 and 2000 then
    raise exception 'Escreva a anotação (até 2000 letras).' using errcode = '22023';
  end if;
  update public.clientes_anotacoes set texto = btrim(p_texto), editado_em = now() where id = v.id;
end;
$$;

create function public.apagar_anotacao_cliente(p_anotacao_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.clientes_anotacoes := privado.anotacao_editavel(p_anotacao_id);
begin
  delete from public.clientes_anotacoes where id = v.id;
end;
$$;

revoke all on function public.anotar_cliente(uuid, text) from public, anon;
revoke all on function public.editar_anotacao_cliente(uuid, text) from public, anon;
revoke all on function public.apagar_anotacao_cliente(uuid) from public, anon;
grant execute on function public.anotar_cliente(uuid, text) to authenticated;
grant execute on function public.editar_anotacao_cliente(uuid, text) to authenticated;
grant execute on function public.apagar_anotacao_cliente(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Crédito e débito da cliente (só controle; não mexe em comanda, caixa ou relatório)
-- ---------------------------------------------------------------------------
create type public.tipo_saldo_cliente as enum ('credito', 'debito');

create table public.clientes_saldo (
  id              uuid primary key default gen_random_uuid(),
  salao_id        uuid not null references public.saloes (id),
  cliente_id      uuid not null,
  tipo            public.tipo_saldo_cliente not null,
  valor_centavos  bigint not null check (valor_centavos between 1 and 100000000),
  descricao       text not null check (char_length(btrim(descricao)) between 3 and 200), -- de onde vem o valor
  data            date not null,
  criado_por      uuid default auth.uid(),
  criado_em       timestamptz not null default now(),
  removido_em     timestamptz,
  removido_por    uuid,
  motivo_remocao  text check (char_length(motivo_remocao) <= 200),
  unique (salao_id, id),
  foreign key (salao_id, cliente_id) references public.clientes (salao_id, id),
  check ((removido_em is null) = (motivo_remocao is null))
);
create index clientes_saldo_cliente_idx on public.clientes_saldo (salao_id, cliente_id, data);
comment on table public.clientes_saldo is 'Crédito e débito da cliente, com a origem. Só controle: não entra na comanda, no caixa nem no relatório.';

-- Histórico com valor e tipo, sem a descrição (pode conter dado pessoal).
create function privado.auditar_saldo_cliente()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_antes  jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'descricao' end;
  v_depois jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'descricao' end;
  v_linha  jsonb := coalesce(v_depois, v_antes);
begin
  if tg_op = 'UPDATE' and v_antes = v_depois then
    return null;
  end if;
  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values ((v_linha ->> 'salao_id')::uuid, auth.uid(), lower(tg_op), tg_table_name, (v_linha ->> 'id')::uuid, v_antes, v_depois);
  return null;
end;
$$;
revoke all on function privado.auditar_saldo_cliente() from public;
create trigger auditar_clientes_saldo after insert or update on public.clientes_saldo
  for each row execute function privado.auditar_saldo_cliente();

alter table public.clientes_saldo enable row level security;
revoke all on public.clientes_saldo from anon, authenticated;
grant select on public.clientes_saldo to authenticated;
create policy "dono, recepção e profissionais veem o saldo" on public.clientes_saldo
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario())
         and coalesce(privado.perfil_no_salao(salao_id) in ('dono', 'recepcao', 'profissional'), false));

create function public.lancar_saldo_cliente(
  p_cliente_id uuid, p_tipo public.tipo_saldo_cliente, p_valor bigint, p_descricao text, p_data date default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_cli public.clientes;
  v_id  uuid;
begin
  select * into v_cli from public.clientes where id = p_cliente_id;
  if v_cli.id is null or coalesce(privado.perfil_no_salao(v_cli.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o dono ou a recepção lançam crédito e débito.' using errcode = '42501';
  end if;
  if v_cli.removido_em is not null then
    raise exception 'Os dados desta cliente foram apagados a pedido dela.' using errcode = '22023';
  end if;
  if p_tipo is null then
    raise exception 'Escolha crédito ou débito.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 or p_valor > 100000000 then
    raise exception 'Informe o valor.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_descricao, ''))) not between 3 and 200 then
    raise exception 'Escreva de onde vem o valor (3 a 200 letras).' using errcode = '22023';
  end if;
  if p_data is not null and (p_data > privado.hoje_brasilia() or p_data < privado.hoje_brasilia() - 3650) then
    raise exception 'Data inválida.' using errcode = '22023';
  end if;
  insert into public.clientes_saldo (salao_id, cliente_id, tipo, valor_centavos, descricao, data)
  values (v_cli.salao_id, v_cli.id, p_tipo, p_valor, btrim(p_descricao), coalesce(p_data, privado.hoje_brasilia()))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.remover_saldo_cliente(p_lancamento_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.clientes_saldo;
begin
  select * into v from public.clientes_saldo where id = p_lancamento_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o dono ou a recepção removem lançamentos.' using errcode = '42501';
  end if;
  if v.removido_em is not null then
    raise exception 'Este lançamento já foi removido.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.clientes_saldo
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = v.id;
end;
$$;

revoke all on function public.lancar_saldo_cliente(uuid, public.tipo_saldo_cliente, bigint, text, date) from public, anon;
revoke all on function public.remover_saldo_cliente(uuid, text) from public, anon;
grant execute on function public.lancar_saldo_cliente(uuid, public.tipo_saldo_cliente, bigint, text, date) to authenticated;
grant execute on function public.remover_saldo_cliente(uuid, text) to authenticated;

-- Comandas de dias anteriores ainda abertas, com o que falta receber (entram como débito na ficha).
create function public.comandas_em_aberto_cliente(p_cliente_id uuid)
returns table(comanda_id uuid, aberta_em timestamptz, total_centavos bigint, pago_centavos bigint, falta_centavos bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_salao uuid;
begin
  select c.salao_id into v_salao from public.clientes c where c.id = p_cliente_id;
  if v_salao is null or coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao', 'profissional'), false) is not true then
    raise exception 'Cliente não encontrada.' using errcode = '42501';
  end if;
  return query
  select x.id, x.aberta_em, x.t, x.p, x.t - x.p
  from (
    select cm.id, cm.aberta_em, privado.total_comanda(cm.id) as t, privado.pago_comanda(cm.id) as p
    from public.comandas cm
    where cm.salao_id = v_salao and cm.cliente_id = p_cliente_id and cm.situacao = 'aberta'
      and cm.aberta_em < privado.inicio_dia(privado.hoje_brasilia())
  ) x
  where x.t > x.p
  order by x.aberta_em;
end;
$$;
revoke all on function public.comandas_em_aberto_cliente(uuid) from public, anon;
grant execute on function public.comandas_em_aberto_cliente(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Histórico de atendimentos (comandas fechadas e abertas; não as canceladas)
-- ---------------------------------------------------------------------------
create function public.historico_cliente(p_cliente_id uuid, p_limite integer default 200)
returns table(comanda_id uuid, data timestamptz, situacao public.situacao_comanda, tipo public.tipo_item_comanda,
              item text, profissional text, quantidade integer, valor_centavos bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_salao uuid;
begin
  select c.salao_id into v_salao from public.clientes c where c.id = p_cliente_id;
  if v_salao is null or coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao', 'profissional'), false) is not true then
    raise exception 'Cliente não encontrada.' using errcode = '42501';
  end if;
  return query
  select cm.id, coalesce(cm.fechada_em, cm.aberta_em), cm.situacao, it.tipo,
         coalesce(s.nome, pr.nome, 'Item'), p.nome, it.quantidade, it.total_centavos
  from public.comandas cm
  join public.comanda_itens it on it.comanda_id = cm.id and it.removido_em is null
  left join public.servicos s on s.id = it.servico_id
  left join public.produtos pr on pr.id = it.produto_id
  left join public.profissionais p on p.id = it.profissional_id
  where cm.salao_id = v_salao and cm.cliente_id = p_cliente_id and cm.situacao <> 'cancelada'
  order by coalesce(cm.fechada_em, cm.aberta_em) desc, it.criado_em
  limit least(greatest(coalesce(p_limite, 200), 1), 500);
end;
$$;
revoke all on function public.historico_cliente(uuid, integer) from public, anon;
grant execute on function public.historico_cliente(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- LGPD: apagar os dados da cliente apaga as anotações e a origem dos lançamentos.
-- ---------------------------------------------------------------------------
create or replace function public.remover_dados_cliente(p_salao_id uuid, p_cliente_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono pode apagar os dados de um cliente.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where id = p_cliente_id and salao_id = p_salao_id) then
    raise exception 'Cliente não encontrado.' using errcode = '22023';
  end if;
  if exists (select 1 from public.clientes where id = p_cliente_id and removido_em is not null) then
    raise exception 'Os dados deste cliente já foram apagados.' using errcode = '22023';
  end if;

  delete from public.clientes_anotacoes where salao_id = p_salao_id and cliente_id = p_cliente_id;
  update public.clientes_saldo set descricao = 'Dados apagados a pedido da cliente'
  where salao_id = p_salao_id and cliente_id = p_cliente_id;

  update public.clientes
     set nome = 'Cliente removido',
         telefone = null,
         nascimento = null,
         observacoes = null,
         ativo = false,
         removido_em = now(),
         atualizado_em = now()
   where id = p_cliente_id and salao_id = p_salao_id;
end;
$$;

-- Os dados entregues à cliente passam a incluir as anotações e o crédito/débito.
create or replace function public.exportar_dados_cliente(p_salao_id uuid, p_cliente_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono pode baixar os dados de um cliente.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where id = p_cliente_id and salao_id = p_salao_id) then
    raise exception 'Cliente não encontrado.' using errcode = '22023';
  end if;
  if exists (select 1 from public.clientes where id = p_cliente_id and removido_em is not null) then
    raise exception 'Os dados pessoais deste cliente já foram apagados.' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'cliente', (
      select jsonb_build_object(
        'nome', c.nome, 'telefone', c.telefone, 'nascimento', c.nascimento, 'observacoes', c.observacoes,
        'ativo', c.ativo, 'cadastrado_em', c.criado_em)
      from public.clientes c
      where c.id = p_cliente_id and c.salao_id = p_salao_id
    ),
    'aceites', coalesce((
      select jsonb_agg(jsonb_build_object('aceitou', a.aceitou, 'origem', a.origem, 'registrado_em', a.registrado_em)
                       order by a.registrado_em)
      from public.consentimentos_whatsapp a
      where a.salao_id = p_salao_id and a.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'horarios', coalesce((
      select jsonb_agg(jsonb_build_object(
               'inicio', i.inicio, 'servico', s.nome, 'profissional', p.nome,
               'situacao', ag.situacao, 'valor', i.preco_centavos)
             order by i.inicio)
      from public.agendamentos ag
      join public.agendamento_itens i on i.agendamento_id = ag.id and i.salao_id = ag.salao_id
      join public.servicos s on s.id = i.servico_id and s.salao_id = ag.salao_id
      join public.profissionais p on p.id = i.profissional_id and p.salao_id = ag.salao_id
      where ag.salao_id = p_salao_id and ag.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'consumo', coalesce((
      select jsonb_agg(x.linha order by x.quando, x.ordem)
      from (
        select cm.aberta_em as quando, it.criado_em as ordem,
               jsonb_build_object(
                 'data', cm.aberta_em, 'situacao', cm.situacao,
                 'item', coalesce(s.nome, pr.nome), 'profissional', p.nome,
                 'quantidade', it.quantidade, 'total', it.total_centavos) as linha
        from public.comandas cm
        join public.comanda_itens it on it.comanda_id = cm.id and it.salao_id = cm.salao_id and it.removido_em is null
        left join public.servicos s on s.id = it.servico_id and s.salao_id = cm.salao_id
        left join public.produtos pr on pr.id = it.produto_id and pr.salao_id = cm.salao_id
        left join public.profissionais p on p.id = it.profissional_id and p.salao_id = cm.salao_id
        where cm.salao_id = p_salao_id and cm.cliente_id = p_cliente_id
        union all
        select cm.aberta_em, 'infinity'::timestamptz,
               jsonb_build_object(
                 'data', cm.aberta_em, 'situacao', cm.situacao,
                 'item', 'Desconto na comanda', 'profissional', null,
                 'quantidade', 1, 'total', -cm.desconto_centavos)
        from public.comandas cm
        where cm.salao_id = p_salao_id and cm.cliente_id = p_cliente_id and cm.desconto_centavos > 0
      ) x
    ), '[]'::jsonb),
    'pagamentos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'data', pg.criado_em, 'forma', pg.forma, 'parcelas', pg.parcelas, 'valor', pg.valor_centavos)
             order by pg.criado_em)
      from public.pagamentos pg
      join public.comandas cm on cm.id = pg.comanda_id and cm.salao_id = pg.salao_id
      where pg.salao_id = p_salao_id and cm.cliente_id = p_cliente_id and pg.removido_em is null
    ), '[]'::jsonb),
    'anotacoes', coalesce((
      select jsonb_agg(jsonb_build_object('data', a.criado_em, 'texto', a.texto) order by a.criado_em)
      from public.clientes_anotacoes a
      where a.salao_id = p_salao_id and a.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'credito_debito', coalesce((
      select jsonb_agg(jsonb_build_object('data', x.data, 'tipo', x.tipo, 'valor', x.valor_centavos, 'origem', x.descricao) order by x.data)
      from public.clientes_saldo x
      where x.salao_id = p_salao_id and x.cliente_id = p_cliente_id and x.removido_em is null
    ), '[]'::jsonb)
  ) into v;

  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'exportar', 'clientes', p_cliente_id, null, null);

  return v;
end;
$$;
