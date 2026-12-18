-- Decisão da dona (17/12/2026): a comissão conta no DIA DO ATENDIMENTO, não no dia em que a comanda foi fechada
-- no sistema. Assim o extrato de cada profissional bate com o caixa e o relatório do mesmo dia
-- (ex.: atendimentos de 12/12 lançados em 17/12 aparecem como comissão de 12/12).
--
-- Dia de uma comissão:
--   * recebimento de dívida -> dia em que a cliente pagou;
--   * caixinha -> dia de lançamento da caixinha;
--   * item da comanda -> dia de lançamento da comanda;
--   * comanda reaberta (sem dia ainda) -> dia em que a comissão foi calculada.
-- Muda: extrato, itens do recibo, "a pagar até", registrar pagamento e o "comissões a pagar" do relatório.
-- O formato devolvido às telas é o mesmo (a data vem ao meio-dia do dia do atendimento).

create function privado.dia_comissao(p_quitacao_id uuid, p_caixinha_id uuid, p_comanda_id uuid, p_criado_em timestamptz)
returns date
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select p.data_lancamento from public.pagamentos p where p.id = p_quitacao_id),
    (select x.data_lancamento from public.caixinhas x where x.id = p_caixinha_id),
    (select co.data_lancamento from public.comandas co where co.id = p_comanda_id),
    (p_criado_em at time zone 'America/Sao_Paulo')::date);
$$;
revoke all on function privado.dia_comissao(uuid, uuid, uuid, timestamptz) from public;

CREATE OR REPLACE FUNCTION public.extrato_comissoes(p_salao_id uuid, p_profissional_id uuid, p_de timestamp with time zone, p_ate timestamp with time zone)
 RETURNS TABLE(id uuid, criado_em timestamp with time zone, comanda_id uuid, estorno boolean, papel papel_comissao, item_nome text, cliente_nome text, valor_item_centavos bigint, percentual integer, taxa_centavos bigint, parte_assistente_centavos bigint, valor_centavos bigint, pago_em date, total_periodo_centavos bigint, quantidade_periodo bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perfil text := privado.perfil_no_salao(p_salao_id);
begin
  if v_perfil is null
     or not coalesce(v_perfil = 'dono' or p_profissional_id = privado.meu_profissional_id(p_salao_id), false) then
    raise exception 'Você só pode ver o próprio extrato.' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate <= p_de or p_ate - p_de > interval '400 days' then
    raise exception 'Escolha um período de até 400 dias.' using errcode = '22023';
  end if;

  return query
  select
    c.id,
    ((privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) + time '12:00') at time zone 'America/Sao_Paulo'),
    c.comanda_id,
    c.estorno_de is not null,
    c.papel,
    case when c.caixinha_id is not null then 'Caixinha' else coalesce(s.nome, pr.nome, 'Item') end,
    case when v_perfil <> 'assistente' then cl.nome end,
    (c.snapshot ->> 'valorCentavos')::bigint,
    (c.snapshot ->> 'percentual')::integer,
    (c.snapshot -> 'resultado' ->> 'taxaDescontadaCentavos')::bigint,
    case when c.papel = 'profissional' and c.caixinha_id is null then (c.snapshot -> 'resultado' ->> 'repasseProfissionalCentavos')::bigint end,
    c.valor_centavos,
    pg.pago_em,
    sum(c.valor_centavos) over ()::bigint,
    count(*) over ()
  from public.comissoes c
  left join public.comanda_itens i on i.id = c.item_id
  join public.comandas co on co.id = c.comanda_id
  left join public.servicos s on s.id = i.servico_id
  left join public.produtos pr on pr.id = i.produto_id
  left join public.clientes cl on cl.id = co.cliente_id
  left join public.pagamentos_comissao pg on pg.id = c.pagamento_id
  where c.salao_id = p_salao_id
    and c.profissional_id = p_profissional_id
    and privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) >= (p_de at time zone 'America/Sao_Paulo')::date
    and privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) < (p_ate at time zone 'America/Sao_Paulo')::date
  order by privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em), c.criado_em, c.estorno_de nulls first;
end;
$function$;

CREATE OR REPLACE FUNCTION public.itens_pagamento_comissao(p_pagamento_id uuid)
 RETURNS TABLE(criado_em timestamp with time zone, item_nome text, estorno boolean, valor_centavos bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select ((privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) + time '12:00') at time zone 'America/Sao_Paulo'),
         case when c.caixinha_id is not null then 'Caixinha' else coalesce(s.nome, pr.nome, 'Item') end,
         c.estorno_de is not null, c.valor_centavos
  from public.pagamentos_comissao pg
  join public.comissoes c on c.id = any (pg.lancamentos)
  left join public.comanda_itens i on i.id = c.item_id
  left join public.servicos s on s.id = i.servico_id
  left join public.produtos pr on pr.id = i.produto_id
  where pg.id = p_pagamento_id
    and pg.salao_id in (select privado.saloes_do_usuario())
    and coalesce(
      privado.perfil_no_salao(pg.salao_id) = 'dono'
      or pg.profissional_id = privado.meu_profissional_id(pg.salao_id), false)
  order by privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em), c.criado_em, c.estorno_de nulls first;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_pagamento_comissao(p_salao_id uuid, p_profissional_id uuid, p_ate date, p_valor_conferido bigint, p_meio meio_pagamento_comissao, p_pago_em date, p_observacao text DEFAULT NULL::text, p_desconto_vales bigint DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids    uuid[];
  v_total  bigint;
  v_menor  timestamptz;
  v_id     uuid;
  v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;
  v_vales  bigint;
  v_resta  bigint;
  v_vale   record;
  v_parte  bigint;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor registra pagamento de comissões.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profissionais p where p.id = p_profissional_id and p.salao_id = p_salao_id) then
    raise exception 'Pessoa não encontrada.' using errcode = '22023';
  end if;
  if p_ate is null or p_ate > v_hoje then
    raise exception 'A data final não pode ser depois de hoje.' using errcode = '22023';
  end if;
  if p_pago_em is null or p_pago_em > v_hoje or p_pago_em < v_hoje - 366 then
    raise exception 'Data do pagamento inválida.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_observacao, '')) > 200 then
    raise exception 'Observação com mais de 200 letras.' using errcode = '22023';
  end if;
  if p_desconto_vales is null or p_desconto_vales < 0 then
    raise exception 'Desconto de vale inválido.' using errcode = '22023';
  end if;

  -- Trava os lançamentos a pagar e os vales desta pessoa (dois pagamentos ao mesmo tempo não usam os mesmos).
  perform 1 from public.comissoes c
  where c.salao_id = p_salao_id and c.profissional_id = p_profissional_id and c.pagamento_id is null
  for update;
  perform 1 from public.vales v
  where v.salao_id = p_salao_id and v.profissional_id = p_profissional_id and v.cancelado_em is null
  for update;

  select array_agg(c.id order by c.criado_em), coalesce(sum(c.valor_centavos), 0), min(((privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) + time '12:00') at time zone 'America/Sao_Paulo'))
  into v_ids, v_total, v_menor
  from public.comissoes c
  where c.salao_id = p_salao_id
    and c.profissional_id = p_profissional_id
    and c.pagamento_id is null
    and privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) <= p_ate;

  if v_total <> coalesce(p_valor_conferido, -1) then
    raise exception 'Os valores mudaram desde que a tela foi aberta. Confira de novo antes de pagar.' using errcode = '22023';
  end if;
  if p_pago_em < (select max(privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em)) from public.comissoes c where c.id = any (v_ids)) then
    raise exception 'A data do pagamento não pode ser antes das comissões que ele quita.' using errcode = '22023';
  end if;
  if v_total <= 0 then
    raise exception 'Não há valor a pagar para esta pessoa no período.' using errcode = '22023';
  end if;

  -- Vales: nunca descontar mais do que está em aberto, nem mais do que o valor a pagar.
  select coalesce(sum(privado.saldo_vale(v.id)), 0) into v_vales
  from public.vales v
  where v.salao_id = p_salao_id and v.profissional_id = p_profissional_id and v.cancelado_em is null;
  if p_desconto_vales > v_vales then
    raise exception 'O desconto é maior que os vales em aberto desta pessoa.' using errcode = '22023';
  end if;
  if p_desconto_vales > v_total then
    raise exception 'O desconto de vale não pode passar do valor a pagar.' using errcode = '22023';
  end if;

  insert into public.pagamentos_comissao (
    salao_id, profissional_id, ate, primeiro_lancamento, valor_centavos, quantidade, lancamentos, meio, pago_em, observacao,
    desconto_vales_centavos)
  values (
    p_salao_id, p_profissional_id, p_ate, (v_menor at time zone 'America/Sao_Paulo')::date, v_total,
    cardinality(v_ids), v_ids, p_meio, p_pago_em, nullif(btrim(coalesce(p_observacao, '')), ''),
    p_desconto_vales)
  returning id into v_id;

  update public.comissoes set pagamento_id = v_id where id = any (v_ids);

  -- Distribui o desconto pelos vales, do mais antigo para o mais novo.
  v_resta := p_desconto_vales;
  for v_vale in
    select v.id, privado.saldo_vale(v.id) as saldo from public.vales v
    where v.salao_id = p_salao_id and v.profissional_id = p_profissional_id and v.cancelado_em is null
    order by v.dado_em, v.criado_em
  loop
    exit when v_resta <= 0;
    continue when v_vale.saldo <= 0;
    v_parte := least(v_vale.saldo, v_resta);
    insert into public.vale_descontos (salao_id, vale_id, pagamento_id, valor_centavos)
    values (p_salao_id, v_vale.id, v_id, v_parte);
    v_resta := v_resta - v_parte;
  end loop;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.saldos_comissao_a_pagar(p_salao_id uuid, p_ate date)
 RETURNS TABLE(profissional_id uuid, total_centavos bigint, quantidade bigint, mais_antigo timestamp with time zone, vales_centavos bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor vê os valores a pagar.' using errcode = '42501';
  end if;
  return query
  select c.profissional_id, sum(c.valor_centavos)::bigint, count(*), min(((privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) + time '12:00') at time zone 'America/Sao_Paulo')),
    coalesce((select sum(privado.saldo_vale(v.id)) from public.vales v
              where v.salao_id = p_salao_id and v.profissional_id = c.profissional_id and v.cancelado_em is null), 0)::bigint
  from public.comissoes c
  where c.salao_id = p_salao_id
    and c.pagamento_id is null
    and privado.dia_comissao(c.quitacao_id, c.caixinha_id, c.comanda_id, c.criado_em) <= p_ate
  group by c.profissional_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.relatorio_periodo(p_salao_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ini timestamptz;
  v_fim timestamptz;
  v_entradas bigint;
  v_taxas bigint;
  v_comissoes bigint;
  v_vales bigint;
  v_despesas bigint;
  v_cx_recebidas bigint;
  v_cx_taxas bigint;
  v_cx_pagas_caixa bigint;
  v_cx_qtd bigint;
  v_permutas bigint;
  v_permutas_qtd bigint;
  v_dividas bigint;
  v_dividas_qtd bigint;
  v_dividas_recebidas bigint;
  v_creditos_usados bigint;
  v_creditos_deixados bigint;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor vê os relatórios.' using errcode = '42501';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 400 then
    raise exception 'Escolha um período de até 400 dias.' using errcode = '22023';
  end if;
  v_ini := privado.inicio_dia(p_de);
  v_fim := privado.inicio_dia(p_ate + 1);

  select coalesce(sum(p.valor_centavos), 0), coalesce(sum(p.taxa_centavos), 0) into v_entradas, v_taxas
  from public.pagamentos p
  where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento between p_de and p_ate
    and p.forma not in ('permuta', 'divida', 'credito_cliente');

  select coalesce(sum(p.valor_centavos) filter (where p.forma = 'permuta'), 0), count(*) filter (where p.forma = 'permuta'),
         coalesce(sum(p.valor_centavos) filter (where p.forma = 'divida'), 0), count(*) filter (where p.forma = 'divida'),
         coalesce(sum(p.valor_centavos) filter (where p.quita_divida_de is not null), 0),
         coalesce(sum(p.valor_centavos) filter (where p.forma = 'credito_cliente'), 0),
         coalesce(sum(p.valor_centavos) filter (where p.vira_credito), 0)
  into v_permutas, v_permutas_qtd, v_dividas, v_dividas_qtd, v_dividas_recebidas, v_creditos_usados, v_creditos_deixados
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

  select coalesce(sum(x.valor_centavos), 0), coalesce(sum(x.taxa_centavos), 0),
         coalesce(sum(x.repasse_centavos) filter (where x.repasse = 'caixa'), 0), count(*)
  into v_cx_recebidas, v_cx_taxas, v_cx_pagas_caixa, v_cx_qtd
  from public.caixinhas x
  where x.salao_id = p_salao_id and x.removido_em is null and x.data_lancamento between p_de and p_ate;

  return jsonb_build_object(
    'de', p_de,
    'ate', p_ate,
    'resultado', jsonb_build_object(
      'entradas', v_entradas,
      'taxas_cartao', v_taxas,
      'comissoes_pagas', v_comissoes,
      'vales', v_vales,
      'despesas', v_despesas,
      'caixinhas_recebidas', v_cx_recebidas,
      'caixinhas_taxas', v_cx_taxas,
      'caixinhas_pagas_caixa', v_cx_pagas_caixa,
      'resultado', v_entradas - v_taxas - v_comissoes - v_vales - v_despesas - v_cx_pagas_caixa
    ),
    'sem_dinheiro', jsonb_build_object(
      'permuta', v_permutas,
      'permuta_quantidade', v_permutas_qtd,
      'divida', v_dividas,
      'divida_quantidade', v_dividas_qtd,
      'dividas_recebidas', v_dividas_recebidas,
      'creditos_usados', v_creditos_usados,
      'creditos_deixados', v_creditos_deixados,
      'dividas_em_aberto', coalesce((
        select sum(p.valor_centavos - privado.quitado_divida(p.id))
        from public.pagamentos p
        join public.comandas cm on cm.id = p.comanda_id
        where p.salao_id = p_salao_id and p.forma = 'divida' and p.removido_em is null and cm.situacao = 'fechada'), 0)
    ),
    'caixinhas', jsonb_build_object(
      'total', v_cx_recebidas,
      'quantidade', v_cx_qtd,
      'por_pessoa', coalesce((
        select jsonb_agg(jsonb_build_object('nome', y.nome, 'total', y.total, 'quantidade', y.qtd) order by y.total desc)
        from (
          select pr.nome, sum(x.valor_centavos)::bigint as total, count(*) as qtd
          from public.caixinhas x
          join public.profissionais pr on pr.id = x.profissional_id
          where x.salao_id = p_salao_id and x.removido_em is null and x.data_lancamento between p_de and p_ate
          group by pr.nome
        ) y), '[]'::jsonb)
    ),
    'por_forma', coalesce((
      select jsonb_agg(jsonb_build_object('forma', f.forma, 'total', f.total, 'quantidade', f.qtd, 'taxas', f.taxas) order by f.total desc)
      from (
        select p.forma, sum(p.valor_centavos)::bigint as total, count(*) as qtd, sum(p.taxa_centavos)::bigint as taxas
        from public.pagamentos p
        where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento between p_de and p_ate
          and p.forma not in ('permuta', 'divida', 'credito_cliente')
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
    'comissoes_a_pagar', coalesce((
      select sum(co.valor_centavos) from public.comissoes co
      where co.salao_id = p_salao_id and co.pagamento_id is null
        and privado.dia_comissao(co.quitacao_id, co.caixinha_id, co.comanda_id, co.criado_em) between p_de and p_ate), 0)
  );
end;
$function$;
