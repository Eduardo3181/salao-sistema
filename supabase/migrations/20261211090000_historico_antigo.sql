-- Histórico de atendimentos do sistema anterior, só para consulta (pedido e decisões da dona, 11/12/2026).
--  * Importado por planilha (só o dono). Fica na ficha da cliente, separado: não entra em caixa,
--    comissões, relatórios nem no Painel do negócio.
--  * A cliente é achada pelo telefone; sem telefone (ou telefone não encontrado), pelo nome
--    (sem diferença de maiúsculas e acentos). Se não existir, é cadastrada só com nome e telefone.
--  * Quem vê: as mesmas pessoas que veem o histórico da ficha hoje (dono, recepção, profissionais).
--  * A última visita do sistema anterior conta em "Clientes que sumiram".
--  * Cada importação tem um "lote": dá para desfazer a importação inteira. Importar a mesma
--    planilha de novo não duplica (linhas iguais de importações anteriores são puladas).
--  * LGPD: entra no "Baixar dados da cliente" e é apagado em "Apagar dados da cliente".

create table public.historico_antigo (
  id              uuid primary key default gen_random_uuid(),
  salao_id        uuid not null references public.saloes (id),
  cliente_id      uuid not null,
  data            date not null check (data >= date '1990-01-01'),
  servico         text not null check (char_length(btrim(servico)) between 1 and 120),
  profissional    text check (profissional is null or char_length(btrim(profissional)) between 1 and 120),
  valor_centavos  bigint check (valor_centavos is null or valor_centavos between 0 and 100000000),
  lote            uuid not null,
  importado_por   uuid default auth.uid(),
  importado_em    timestamptz not null default now(),
  unique (salao_id, id),
  foreign key (salao_id, cliente_id) references public.clientes (salao_id, id)
);
create index historico_antigo_cliente_idx on public.historico_antigo (salao_id, cliente_id, data desc);
create index historico_antigo_lote_idx on public.historico_antigo (salao_id, lote);
comment on table public.historico_antigo is 'Atendimentos do sistema anterior, importados por planilha. Só consulta: fora de caixa, comissões e relatórios.';

alter table public.historico_antigo enable row level security;
revoke all on public.historico_antigo from anon, authenticated;
grant select on public.historico_antigo to authenticated;
create policy "dono, recepção e profissionais veem o histórico anterior" on public.historico_antigo
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario())
         and coalesce(privado.perfil_no_salao(salao_id) in ('dono', 'recepcao', 'profissional'), false));

-- Nome para comparar: sem espaços sobrando, minúsculo e sem acento.
create function privado.nome_para_busca(p text)
returns text
language sql immutable set search_path = ''
as $$
  select lower(translate(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN'));
$$;
revoke all on function privado.nome_para_busca(text) from public;
grant execute on function privado.nome_para_busca(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Porta: importar um pedaço da planilha (até 1000 linhas por vez; a tela manda em partes com o mesmo lote).
-- Cada linha: {data, cliente, telefone, servico, profissional, valor_centavos}.
-- ---------------------------------------------------------------------------
create function public.importar_historico(p_salao_id uuid, p_linhas jsonb, p_lote uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha      jsonb;
  v_nome       text;
  v_tel        text;
  v_cliente    uuid;
  v_data       date;
  v_servico    text;
  v_prof       text;
  v_valor      bigint;
  v_inseridas  integer := 0;
  v_repetidas  integer := 0;
  v_novas      integer := 0;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o dono pode importar o histórico.' using errcode = '42501';
  end if;
  if p_lote is null then
    raise exception 'Importação sem identificação.' using errcode = '22023';
  end if;
  if exists (select 1 from public.historico_antigo h where h.lote = p_lote and h.salao_id <> p_salao_id) then
    raise exception 'Importação inválida.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) not between 1 and 1000 then
    raise exception 'Envie de 1 a 1000 linhas por vez.' using errcode = '22023';
  end if;

  for v_linha in select * from jsonb_array_elements(p_linhas) loop
    v_nome := btrim(regexp_replace(coalesce(v_linha ->> 'cliente', ''), '\s+', ' ', 'g'));
    v_tel := nullif(v_linha ->> 'telefone', '');
    v_servico := btrim(coalesce(v_linha ->> 'servico', ''));
    v_prof := nullif(btrim(coalesce(v_linha ->> 'profissional', '')), '');
    v_valor := (v_linha ->> 'valor_centavos')::bigint;
    v_data := (v_linha ->> 'data')::date;
    if char_length(v_nome) not between 2 and 120 then
      raise exception 'Nome de cliente inválido.' using errcode = '22023';
    end if;
    if v_tel is not null and v_tel !~ '^[0-9]{10,11}$' then
      raise exception 'Telefone inválido.' using errcode = '22023';
    end if;
    if v_data is null or v_data > privado.hoje_brasilia() then
      raise exception 'Data inválida.' using errcode = '22023';
    end if;

    -- Acha a cliente: telefone; senão (ou se o telefone não estiver cadastrado), o nome.
    v_cliente := null;
    if v_tel is not null then
      select c.id into v_cliente from public.clientes c
      where c.salao_id = p_salao_id and c.removido_em is null and c.telefone = v_tel
      order by c.ativo desc, c.criado_em limit 1;
    end if;
    if v_cliente is null then
      select c.id into v_cliente from public.clientes c
      where c.salao_id = p_salao_id and c.removido_em is null
        and privado.nome_para_busca(c.nome) = privado.nome_para_busca(v_nome)
      order by c.ativo desc, c.criado_em limit 1;
    end if;
    if v_cliente is null then
      insert into public.clientes (salao_id, nome, telefone) values (p_salao_id, v_nome, v_tel) returning id into v_cliente;
      v_novas := v_novas + 1;
    end if;

    -- Já veio numa importação anterior? Pula (importar de novo não duplica).
    if exists (
      select 1 from public.historico_antigo h
      where h.salao_id = p_salao_id and h.cliente_id = v_cliente and h.data = v_data and h.lote <> p_lote
        and h.servico = v_servico and h.profissional is not distinct from v_prof and h.valor_centavos is not distinct from v_valor
    ) then
      v_repetidas := v_repetidas + 1;
      continue;
    end if;

    insert into public.historico_antigo (salao_id, cliente_id, data, servico, profissional, valor_centavos, lote)
    values (p_salao_id, v_cliente, v_data, v_servico, v_prof, v_valor, p_lote);
    v_inseridas := v_inseridas + 1;
  end loop;

  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'importar', 'historico_antigo', p_lote, null,
          jsonb_build_object('inseridas', v_inseridas, 'repetidas', v_repetidas, 'clientes_novas', v_novas));

  return jsonb_build_object('inseridas', v_inseridas, 'repetidas', v_repetidas, 'clientes_novas', v_novas);
end;
$$;
revoke all on function public.importar_historico(uuid, jsonb, uuid) from public, anon;
grant execute on function public.importar_historico(uuid, jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Porta: desfazer uma importação do histórico (só o dono). Apaga as linhas daquele lote.
-- As clientes cadastradas na importação continuam (podem já ter outros dados).
-- ---------------------------------------------------------------------------
create function public.desfazer_importacao_historico(p_salao_id uuid, p_lote uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_qtd integer;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o dono pode desfazer a importação.' using errcode = '42501';
  end if;
  delete from public.historico_antigo where salao_id = p_salao_id and lote = p_lote;
  get diagnostics v_qtd = row_count;
  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'desfazer', 'historico_antigo', p_lote, jsonb_build_object('apagadas', v_qtd), null);
  return v_qtd;
end;
$$;
revoke all on function public.desfazer_importacao_historico(uuid, uuid) from public, anon;
grant execute on function public.desfazer_importacao_historico(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- LGPD: apagar e baixar os dados da cliente incluem o histórico anterior.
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
  delete from public.clientes_lembretes where salao_id = p_salao_id and cliente_id = p_cliente_id;
  delete from public.historico_antigo where salao_id = p_salao_id and cliente_id = p_cliente_id;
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
    ), '[]'::jsonb),
    'historico_sistema_anterior', coalesce((
      select jsonb_agg(jsonb_build_object('data', h.data, 'servico', h.servico, 'profissional', h.profissional, 'valor', h.valor_centavos)
                       order by h.data)
      from public.historico_antigo h
      where h.salao_id = p_salao_id and h.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'lembretes', coalesce((
      select jsonb_agg(jsonb_build_object('data', l.data, 'nota', l.nota) order by l.data)
      from public.clientes_lembretes l
      where l.salao_id = p_salao_id and l.cliente_id = p_cliente_id
    ), '[]'::jsonb)
  ) into v;

  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'exportar', 'clientes', p_cliente_id, null, null);

  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clientes que sumiram: a última visita do sistema anterior também conta.
-- ---------------------------------------------------------------------------
create or replace function public.clientes_sumidas(p_salao_id uuid, p_dias integer)
returns table (id uuid, nome text, telefone text, recusou_mensagens boolean, ultima_visita date,
               dias_sem_vir integer, visitas integer, gasto_medio bigint, profissionais text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_perfil text := privado.perfil_no_salao(p_salao_id);
  v_prof   uuid;
  v_hoje   date := privado.hoje_brasilia();
begin
  if v_perfil is null or v_perfil = 'assistente'
     or (v_perfil = 'profissional' and not coalesce(
           (select c.profissionais_veem_clientes_sumidas from public.configuracao_salao c where c.salao_id = p_salao_id), false)) then
    raise exception 'Sem acesso à lista de clientes que sumiram.' using errcode = '42501';
  end if;
  if p_dias is null or p_dias < 1 or p_dias > 3650 then
    raise exception 'Escolha um número de dias entre 1 e 3650.' using errcode = '22023';
  end if;
  if v_perfil = 'profissional' then
    v_prof := privado.meu_profissional_id(p_salao_id);
  end if;

  return query
    with visitas as (
      select cm.cliente_id, cm.id as comanda_id, (cm.aberta_em at time zone 'America/Sao_Paulo')::date as dia
      from public.comandas cm
      where cm.salao_id = p_salao_id and cm.situacao = 'fechada'
    ),
    antigas as (
      select h.cliente_id, h.data as dia, sum(coalesce(h.valor_centavos, 0))::bigint as total,
             string_agg(distinct h.profissional, ', ') as profs
      from public.historico_antigo h
      where h.salao_id = p_salao_id
      group by h.cliente_id, h.data
    ),
    todas as (
      select v.cliente_id, v.dia, privado.total_comanda(v.comanda_id) as total from visitas v
      union all
      select a.cliente_id, a.dia, a.total from antigas a
    ),
    resumo as (
      select t.cliente_id, max(t.dia) as ultima, count(*)::integer as qtd,
             (sum(t.total) / count(*))::bigint as media
      from todas t
      group by t.cliente_id
    )
    select c.id, c.nome, c.telefone,
           coalesce((select not a.aceitou from public.consentimentos_whatsapp a
                     where a.salao_id = c.salao_id and a.cliente_id = c.id
                     order by a.registrado_em desc limit 1), false),
           r.ultima, (v_hoje - r.ultima)::integer, r.qtd,
           case when v_perfil = 'dono' then r.media end,
           coalesce(
             (select string_agg(distinct p.nome, ', ')
                from visitas v
                join public.comanda_itens it on it.comanda_id = v.comanda_id and it.removido_em is null
                join public.profissionais p on p.id = it.profissional_id and p.salao_id = p_salao_id
               where v.cliente_id = c.id and v.dia = r.ultima),
             (select a.profs from antigas a where a.cliente_id = c.id and a.dia = r.ultima))
    from resumo r
    join public.clientes c on c.id = r.cliente_id and c.salao_id = p_salao_id
    where c.ativo and c.removido_em is null
      and r.ultima <= v_hoje - p_dias
      and not exists (
        select 1 from public.agendamentos ag
        join public.agendamento_itens ai on ai.agendamento_id = ag.id and ai.salao_id = ag.salao_id
        where ag.salao_id = p_salao_id and ag.cliente_id = c.id
          and ag.situacao not in ('cancelado', 'faltou', 'concluido') and ai.inicio > now())
      and (v_prof is null and v_perfil <> 'profissional' or exists (
        select 1 from visitas v
        join public.comanda_itens it on it.comanda_id = v.comanda_id and it.removido_em is null
        where v.cliente_id = c.id and it.profissional_id = v_prof)
        or exists (
        select 1 from public.historico_antigo h
        join public.profissionais p on p.id = v_prof
        where h.salao_id = p_salao_id and h.cliente_id = c.id
          and privado.nome_para_busca(h.profissional) = privado.nome_para_busca(p.nome)))
    order by r.ultima desc, lower(c.nome)
    limit 500;
end;
$$;
