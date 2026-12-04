-- "Lançar no dia" (decisões da dona, 04/12/2026):
-- 1) Ao receber, a pessoa escolhe em que dia o pagamento conta; a tela sugere o dia do atendimento.
-- 2) Esse dia vale para o relatório, para o caixa (inclusive dinheiro) e para as comissões.
--    Se o caixa daquele dia já estiver fechado, a tela avisa; o movimento fica no Registro de atividades.
-- 3) Até 31 dias para trás; nunca no futuro.
-- A hora real em que o pagamento foi registrado continua em criado_em (e no Registro de atividades).

-- ---------------------------------------------------------------------------
-- Colunas novas (com o dia de hoje para o que já existe; sem gerar registro de auditoria)
-- ---------------------------------------------------------------------------
alter table public.pagamentos add column data_lancamento date;
alter table public.comandas add column data_lancamento date;

alter table public.pagamentos disable trigger auditar_pagamentos;
update public.pagamentos set data_lancamento = (criado_em at time zone 'America/Sao_Paulo')::date;
alter table public.pagamentos enable trigger auditar_pagamentos;

alter table public.comandas disable trigger auditar_comandas;
alter table public.comandas disable trigger tocar_atualizado_em;
update public.comandas set data_lancamento = (fechada_em at time zone 'America/Sao_Paulo')::date where fechada_em is not null;
alter table public.comandas enable trigger tocar_atualizado_em;
alter table public.comandas enable trigger auditar_comandas;

alter table public.pagamentos
  alter column data_lancamento set not null,
  alter column data_lancamento set default ((now() at time zone 'America/Sao_Paulo')::date);
comment on column public.pagamentos.data_lancamento is 'Dia em que o pagamento conta (relatório, caixa). Escolhido ao receber; até 31 dias para trás.';
comment on column public.comandas.data_lancamento is 'Dia em que a comanda fechada conta (vendas e comissões). Vem do pagamento que fechou a comanda.';
create index pagamentos_lancamento_idx on public.pagamentos (salao_id, data_lancamento);
create index comandas_lancamento_idx on public.comandas (salao_id, data_lancamento) where situacao = 'fechada';

grant select (data_lancamento) on public.pagamentos to authenticated;
grant select (data_lancamento) on public.comandas to authenticated;

-- ---------------------------------------------------------------------------
-- Regra do dia: vazio = hoje; entre hoje-31 e hoje.
-- ---------------------------------------------------------------------------
create function privado.dia_de_lancamento(p_data date)
returns date
language plpgsql stable set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if p_data is null then
    return v_hoje;
  end if;
  if p_data > v_hoje then
    raise exception 'Não dá para lançar num dia que ainda não chegou.' using errcode = '22023';
  end if;
  if p_data < v_hoje - 31 then
    raise exception 'Dá para lançar no máximo 31 dias para trás.' using errcode = '22023';
  end if;
  return p_data;
end;
$$;
revoke all on function privado.dia_de_lancamento(date) from public;
grant execute on function privado.dia_de_lancamento(date) to authenticated;

-- ---------------------------------------------------------------------------
-- Receber pagamento: novo parâmetro p_data (dia de lançamento)
-- ---------------------------------------------------------------------------
drop function public.registrar_pagamento(uuid, public.forma_pagamento, bigint, integer, bigint);
create function public.registrar_pagamento(
  p_comanda_id uuid,
  p_forma public.forma_pagamento,
  p_valor bigint,
  p_parcelas integer default 1,
  p_recebido bigint default null,
  p_data date default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_salao     uuid := privado.comanda_aberta(p_comanda_id);
  v_total     bigint;
  v_pago      bigint;
  v_taxa      integer;
  v_fechou    boolean := false;
  v_dia       date := privado.dia_de_lancamento(p_data);
begin
  if not privado.pode_receber_comanda(p_comanda_id) then
    raise exception 'Você não pode receber pagamentos nesta comanda.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.comanda_itens i where i.comanda_id = p_comanda_id and i.removido_em is null) then
    raise exception 'Lance pelo menos um item antes de receber.' using errcode = '22023';
  end if;

  -- Trava a comanda para dois pagamentos ao mesmo tempo não passarem do total.
  perform 1 from public.comandas where id = p_comanda_id for update;
  v_total := privado.total_comanda(p_comanda_id);
  v_pago := privado.pago_comanda(p_comanda_id);

  if p_valor is null or p_valor < 1 then
    raise exception 'Informe o valor.' using errcode = '22023';
  end if;
  if p_valor > v_total - v_pago then
    raise exception 'O valor é maior do que falta pagar. No dinheiro, informe quanto a cliente entregou para calcular o troco.' using errcode = '22023';
  end if;
  if p_forma <> 'dinheiro' and p_recebido is not null then
    raise exception 'Troco só no dinheiro.' using errcode = '22023';
  end if;
  if p_forma = 'credito_parcelado' and (p_parcelas is null or p_parcelas not between 2 and 24) then
    raise exception 'Escolha de 2 a 24 parcelas.' using errcode = '22023';
  end if;
  if p_forma <> 'credito_parcelado' and coalesce(p_parcelas, 1) <> 1 then
    raise exception 'Parcelas só no crédito parcelado.' using errcode = '22023';
  end if;

  select t.taxa_centesimos into v_taxa
  from public.taxas_cartao t
  where t.salao_id = v_salao and t.forma = p_forma and t.parcelas = coalesce(p_parcelas, 1);
  v_taxa := coalesce(v_taxa, 0);

  insert into public.pagamentos (
    salao_id, comanda_id, forma, valor_centavos, parcelas, recebido_centavos, taxa_centesimos, taxa_centavos, data_lancamento)
  values (
    v_salao, p_comanda_id, p_forma, p_valor, coalesce(p_parcelas, 1), p_recebido, v_taxa,
    -- arredonda para o centavo mais próximo, só com números inteiros
    (p_valor * v_taxa + 5000) / 10000,
    v_dia);

  if v_pago + p_valor >= v_total then
    update public.comandas set situacao = 'fechada', fechada_em = now(), data_lancamento = v_dia where id = p_comanda_id;
    v_fechou := true;
  end if;

  return jsonb_build_object('fechou', v_fechou, 'falta_centavos', greatest(v_total - v_pago - p_valor, 0));
end;
$$;
revoke all on function public.registrar_pagamento(uuid, public.forma_pagamento, bigint, integer, bigint, date) from public, anon;
grant execute on function public.registrar_pagamento(uuid, public.forma_pagamento, bigint, integer, bigint, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Fechar sem receber (tudo já pago ou com desconto): mesmo dia escolhido; se não escolher, o do último pagamento.
-- ---------------------------------------------------------------------------
drop function public.fechar_comanda(uuid);
create function public.fechar_comanda(p_comanda_id uuid, p_data date default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_dia date;
begin
  perform privado.comanda_aberta(p_comanda_id);
  if not privado.pode_receber_comanda(p_comanda_id) then
    raise exception 'Você não pode fechar esta comanda.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.comanda_itens i where i.comanda_id = p_comanda_id and i.removido_em is null) then
    raise exception 'Comanda sem itens: cancele em vez de fechar.' using errcode = '22023';
  end if;
  if privado.pago_comanda(p_comanda_id) < privado.total_comanda(p_comanda_id) then
    raise exception 'Ainda falta receber parte do valor.' using errcode = '22023';
  end if;
  v_dia := privado.dia_de_lancamento(coalesce(
    p_data,
    (select max(p.data_lancamento) from public.pagamentos p where p.comanda_id = p_comanda_id and p.removido_em is null)));
  update public.comandas set situacao = 'fechada', fechada_em = now(), data_lancamento = v_dia where id = p_comanda_id;
end;
$$;
revoke all on function public.fechar_comanda(uuid, date) from public, anon;
grant execute on function public.fechar_comanda(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Reabrir: a comanda volta a não ter dia de lançamento (é escolhido de novo ao fechar).
-- ---------------------------------------------------------------------------
create or replace function public.reabrir_comanda(p_comanda_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.comandas;
begin
  select * into v from public.comandas where id = p_comanda_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o dono podem reabrir comandas.' using errcode = '42501';
  end if;
  if v.situacao <> 'fechada' then
    raise exception 'Só comanda fechada pode ser reaberta.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo da reabertura (3 a 200 letras).' using errcode = '22023';
  end if;
  perform privado.estornar_comissoes(p_comanda_id);
  update public.comandas
  set situacao = 'aberta', fechada_em = null, data_lancamento = null, reaberta_em = now(), motivo_reabertura = btrim(p_motivo)
  where id = p_comanda_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Comissões: contam no dia de lançamento da comanda (meio-dia daquele dia, para cair no período certo).
-- ---------------------------------------------------------------------------
create or replace function public.gravar_comissoes(p_comanda_id uuid, p_fechada_em timestamp with time zone, p_itens jsonb, p_assistentes jsonb, p_lancamentos jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v public.comandas;
  x jsonb;
  v_item public.comanda_itens;
  v_quando timestamptz;
begin
  select * into v from public.comandas where id = p_comanda_id for update;
  if v.id is null or v.situacao <> 'fechada' or v.fechada_em is distinct from p_fechada_em then
    return false; -- mudou enquanto calculava: quem chamou tenta de novo
  end if;
  if v.comissao_calculada_em is not null then
    return true; -- já calculada (dois cliques ao mesmo tempo)
  end if;
  -- Lançada em dia passado: a comissão conta naquele dia; senão, agora.
  v_quando := case
    when v.data_lancamento is not null and v.data_lancamento < (now() at time zone 'America/Sao_Paulo')::date
      then privado.inicio_dia(v.data_lancamento) + interval '12 hours'
    else now()
  end;

  -- Todos os itens ativos precisam vir com snapshot, e só eles.
  if (select count(*) from public.comanda_itens i where i.comanda_id = p_comanda_id and i.removido_em is null)
     <> jsonb_array_length(coalesce(p_itens, '[]'::jsonb)) then
    raise exception 'Itens do cálculo não conferem com a comanda.' using errcode = '22023';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) loop
    update public.comanda_itens set regra_snapshot = x -> 'snapshot'
    where id = (x ->> 'item_id')::uuid and comanda_id = p_comanda_id and removido_em is null;
    if not found then
      raise exception 'Item do cálculo não pertence à comanda.' using errcode = '22023';
    end if;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p_assistentes, '[]'::jsonb)) loop
    update public.comanda_item_assistentes a
    set valor_centavos = (x ->> 'valor_centavos')::bigint, regra_snapshot = x -> 'snapshot'
    from public.comanda_itens i
    where a.item_id = (x ->> 'item_id')::uuid and a.assistente_id = (x ->> 'assistente_id')::uuid
      and i.id = a.item_id and i.comanda_id = p_comanda_id;
    if not found then
      raise exception 'Assistente do cálculo não está no item.' using errcode = '22023';
    end if;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p_lancamentos, '[]'::jsonb)) loop
    select * into v_item from public.comanda_itens
    where id = (x ->> 'item_id')::uuid and comanda_id = p_comanda_id and removido_em is null;
    if v_item.id is null then
      raise exception 'Lançamento de item que não está na comanda.' using errcode = '22023';
    end if;
    if (x ->> 'papel') = 'profissional' and v_item.profissional_id is distinct from (x ->> 'profissional_id')::uuid then
      raise exception 'Comissão para quem não fez o item.' using errcode = '22023';
    end if;
    if (x ->> 'papel') = 'assistente' and not exists (
      select 1 from public.comanda_item_assistentes a
      where a.item_id = v_item.id and a.assistente_id = (x ->> 'profissional_id')::uuid) then
      raise exception 'Comissão para assistente que não está no item.' using errcode = '22023';
    end if;
    insert into public.comissoes (salao_id, comanda_id, item_id, profissional_id, papel, valor_centavos, snapshot, criado_em)
    values (v.salao_id, p_comanda_id, v_item.id, (x ->> 'profissional_id')::uuid,
            (x ->> 'papel')::public.papel_comissao, (x ->> 'valor_centavos')::bigint, v_item.regra_snapshot, v_quando);
  end loop;

  update public.comandas set comissao_calculada_em = now() where id = p_comanda_id;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Caixa do dia: pagamentos pelo dia de lançamento.
-- ---------------------------------------------------------------------------
create or replace function privado.numeros_caixa(p_salao_id uuid, p_data date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_troco bigint;
  v_formas jsonb;
  v_dinheiro bigint;
  v_retiradas bigint;
  v_reforcos bigint;
  v_comissoes bigint;
  v_vales bigint;
  v_despesas bigint;
begin
  select c.troco_inicial_centavos into v_troco from public.caixas c where c.salao_id = p_salao_id and c.data = p_data;

  select coalesce(jsonb_object_agg(f.forma, f.total), '{}'::jsonb) into v_formas
  from (
    select p.forma, sum(p.valor_centavos)::bigint as total
    from public.pagamentos p
    where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento = p_data
    group by p.forma
  ) f;
  v_dinheiro := coalesce((v_formas ->> 'dinheiro')::bigint, 0);

  select coalesce(sum(m.valor_centavos) filter (where m.tipo = 'retirada'), 0),
         coalesce(sum(m.valor_centavos) filter (where m.tipo = 'reforco'), 0)
  into v_retiradas, v_reforcos
  from public.caixa_movimentos m
  where m.salao_id = p_salao_id and m.data = p_data and m.cancelado_em is null;

  select coalesce(sum(pc.valor_centavos - pc.desconto_vales_centavos), 0) into v_comissoes
  from public.pagamentos_comissao pc
  where pc.salao_id = p_salao_id and pc.meio = 'dinheiro' and pc.pago_em = p_data and pc.cancelado_em is null;

  select coalesce(sum(v.valor_centavos), 0) into v_vales
  from public.vales v
  where v.salao_id = p_salao_id and v.meio = 'dinheiro' and v.dado_em = p_data and v.cancelado_em is null;

  select coalesce(sum(d.valor_centavos), 0) into v_despesas
  from public.despesas d
  where d.salao_id = p_salao_id and d.forma = 'dinheiro' and d.pago_em = p_data and d.cancelado_em is null;

  return jsonb_build_object(
    'troco_inicial', coalesce(v_troco, 0),
    'entradas_por_forma', v_formas,
    'dinheiro_recebido', v_dinheiro,
    'reforcos', v_reforcos,
    'retiradas', v_retiradas,
    'comissoes_dinheiro', v_comissoes,
    'vales_dinheiro', v_vales,
    'despesas_dinheiro', v_despesas,
    'esperado_dinheiro', coalesce(v_troco, 0) + v_dinheiro + v_reforcos - v_retiradas - v_comissoes - v_vales - v_despesas
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Relatório: pagamentos e comandas pelo dia de lançamento.
-- ---------------------------------------------------------------------------
create or replace function public.relatorio_periodo(p_salao_id uuid, p_de date, p_ate date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ini timestamptz;
  v_fim timestamptz;
  v_entradas bigint;
  v_taxas bigint;
  v_comissoes bigint;
  v_vales bigint;
  v_despesas bigint;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono vê os relatórios.' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 400 then
    raise exception 'Escolha um período de até 400 dias.' using errcode = '22023';
  end if;
  v_ini := privado.inicio_dia(p_de);
  v_fim := privado.inicio_dia(p_ate + 1);

  select coalesce(sum(p.valor_centavos), 0), coalesce(sum(p.taxa_centavos), 0) into v_entradas, v_taxas
  from public.pagamentos p
  where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento between p_de and p_ate;

  select coalesce(sum(pc.valor_centavos - pc.desconto_vales_centavos), 0) into v_comissoes
  from public.pagamentos_comissao pc
  where pc.salao_id = p_salao_id and pc.cancelado_em is null and pc.pago_em between p_de and p_ate;

  select coalesce(sum(v.valor_centavos), 0) into v_vales
  from public.vales v
  where v.salao_id = p_salao_id and v.cancelado_em is null and v.dado_em between p_de and p_ate;

  select coalesce(sum(d.valor_centavos), 0) into v_despesas
  from public.despesas d
  where d.salao_id = p_salao_id and d.cancelado_em is null and d.pago_em between p_de and p_ate;

  return jsonb_build_object(
    'de', p_de,
    'ate', p_ate,
    'resultado', jsonb_build_object(
      'entradas', v_entradas,
      'taxas_cartao', v_taxas,
      'comissoes_pagas', v_comissoes,
      'vales', v_vales,
      'despesas', v_despesas,
      'resultado', v_entradas - v_taxas - v_comissoes - v_vales - v_despesas
    ),
    'por_forma', coalesce((
      select jsonb_agg(jsonb_build_object('forma', f.forma, 'total', f.total, 'quantidade', f.qtd, 'taxas', f.taxas) order by f.total desc)
      from (
        select p.forma, sum(p.valor_centavos)::bigint as total, count(*) as qtd, sum(p.taxa_centavos)::bigint as taxas
        from public.pagamentos p
        where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento between p_de and p_ate
        group by p.forma
      ) f), '[]'::jsonb),
    'por_profissional', coalesce((
      select jsonb_agg(jsonb_build_object('nome', x.nome, 'servicos', x.servicos, 'produtos', x.produtos, 'total', x.total, 'quantidade', x.qtd) order by x.total desc)
      from (
        select coalesce(pr.nome, 'Sem profissional') as nome,
               coalesce(sum(i.total_centavos) filter (where i.tipo = 'servico'), 0)::bigint as servicos,
               coalesce(sum(i.total_centavos) filter (where i.tipo = 'produto'), 0)::bigint as produtos,
               sum(i.total_centavos)::bigint as total,
               count(*) as qtd
        from public.comanda_itens i
        join public.comandas c on c.id = i.comanda_id
        left join public.profissionais pr on pr.id = i.profissional_id
        where c.salao_id = p_salao_id and c.situacao = 'fechada' and c.data_lancamento between p_de and p_ate
          and i.removido_em is null
        group by pr.nome
      ) x), '[]'::jsonb),
    'por_item', coalesce((
      select jsonb_agg(jsonb_build_object('tipo', x.tipo, 'nome', x.nome, 'quantidade', x.qtd, 'total', x.total) order by x.total desc)
      from (
        select i.tipo, coalesce(s.nome, pd.nome, 'Item') as nome, sum(i.quantidade)::bigint as qtd, sum(i.total_centavos)::bigint as total
        from public.comanda_itens i
        join public.comandas c on c.id = i.comanda_id
        left join public.servicos s on s.id = i.servico_id
        left join public.produtos pd on pd.id = i.produto_id
        where c.salao_id = p_salao_id and c.situacao = 'fechada' and c.data_lancamento between p_de and p_ate
          and i.removido_em is null
        group by i.tipo, coalesce(s.nome, pd.nome, 'Item')
      ) x), '[]'::jsonb),
    'descontos_comanda', coalesce((
      select sum(c.desconto_centavos) from public.comandas c
      where c.salao_id = p_salao_id and c.situacao = 'fechada' and c.data_lancamento between p_de and p_ate), 0),
    'comandas_fechadas', (
      select count(*) from public.comandas c
      where c.salao_id = p_salao_id and c.situacao = 'fechada' and c.data_lancamento between p_de and p_ate),
    'por_categoria', coalesce((
      select jsonb_agg(jsonb_build_object('nome', x.nome, 'total', x.total, 'quantidade', x.qtd) order by x.total desc)
      from (
        select cd.nome, sum(d.valor_centavos)::bigint as total, count(*) as qtd
        from public.despesas d
        join public.categorias_despesa cd on cd.id = d.categoria_id
        where d.salao_id = p_salao_id and d.cancelado_em is null and d.pago_em between p_de and p_ate
        group by cd.nome
      ) x), '[]'::jsonb),
    -- Informativo: comissões geradas no período que ainda não foram pagas.
    'comissoes_a_pagar', coalesce((
      select sum(co.valor_centavos) from public.comissoes co
      where co.salao_id = p_salao_id and co.pagamento_id is null and co.criado_em >= v_ini and co.criado_em < v_fim), 0)
  );
end;
$$;
