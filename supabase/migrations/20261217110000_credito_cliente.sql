-- Pedido da dona (17/12/2026), "opção A": a cliente deixa um valor a mais de crédito e usa na próxima visita.
--
-- * Valor a mais: ao receber, o que passa do total da comanda vira crédito da cliente. Fica gravado como um
--   pagamento à parte, marcado "vira_credito" (o dinheiro entrou no caixa do dia, na forma usada), que NÃO conta
--   para pagar a comanda nem para a comissão. Na ficha da cliente entra um crédito ligado a esse pagamento.
-- * Usar o crédito: forma de pagamento "Crédito da cliente". Desconta do saldo (débito ligado ao pagamento),
--   NÃO entra no caixa nem no "Entrou" do relatório (o dinheiro já entrou antes). A comissão conta normalmente.
-- * Remover o pagamento desfaz o lançamento na ficha. Crédito que já foi usado não pode ser removido.
-- * Os lançamentos automáticos da ficha só saem removendo o pagamento na comanda.
-- Valores em centavos (bigint).

alter table public.pagamentos add column vira_credito boolean not null default false;
alter table public.pagamentos add constraint pagamentos_vira_credito_forma
  check (not vira_credito or (forma in ('dinheiro', 'pix', 'debito', 'credito_vista', 'credito_parcelado') and quita_divida_de is null and recebido_centavos is null));
alter table public.pagamentos add constraint pagamentos_credito_cliente_simples
  check (forma <> 'credito_cliente' or (recebido_centavos is null and parcelas = 1 and taxa_centavos = 0 and quita_divida_de is null));
comment on column public.pagamentos.vira_credito is 'Valor a mais que a cliente deixou de crédito (entrou no caixa; não paga a comanda nem gera comissão).';
grant select (vira_credito) on public.pagamentos to authenticated;

alter table public.clientes_saldo add column pagamento_id uuid references public.pagamentos (id);
create index clientes_saldo_pagamento_idx on public.clientes_saldo (pagamento_id) where pagamento_id is not null;
comment on column public.clientes_saldo.pagamento_id is 'Lançamento automático: o pagamento da comanda que gerou este crédito (ou usou este crédito).';
grant select (pagamento_id) on public.clientes_saldo to authenticated;

-- Crédito que a cliente tem para usar: créditos menos débitos lançados na ficha (sem os removidos).
create function privado.credito_disponivel(p_cliente_id uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(case when s.tipo = 'credito' then s.valor_centavos else -s.valor_centavos end), 0)::bigint
  from public.clientes_saldo s
  where s.cliente_id = p_cliente_id and s.removido_em is null;
$$;
revoke all on function privado.credito_disponivel(uuid) from public;

-- Para a tela da comanda: quanto de crédito a cliente desta comanda tem.
create function public.credito_cliente_comanda(p_comanda_id uuid)
returns bigint
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cli uuid;
begin
  if not privado.pode_receber_comanda(p_comanda_id) then
    return 0;
  end if;
  select c.cliente_id into v_cli from public.comandas c where c.id = p_comanda_id;
  return greatest(coalesce(privado.credito_disponivel(v_cli), 0), 0);
end;
$$;
revoke all on function public.credito_cliente_comanda(uuid) from public, anon;
grant execute on function public.credito_cliente_comanda(uuid) to authenticated;

-- O que já foi pago da comanda: o valor deixado de crédito não conta.
CREATE OR REPLACE FUNCTION privado.pago_comanda(p_comanda_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(sum(p.valor_centavos), 0)::bigint
  from public.pagamentos p
  where p.comanda_id = p_comanda_id and p.removido_em is null and p.quita_divida_de is null and not p.vira_credito;
$function$;

-- Receber pagamento: agora também com "Crédito da cliente".
CREATE OR REPLACE FUNCTION public.registrar_pagamento(p_comanda_id uuid, p_forma public.forma_pagamento, p_valor bigint, p_parcelas integer DEFAULT 1, p_recebido bigint DEFAULT NULL::bigint, p_data date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao     uuid := privado.comanda_aberta(p_comanda_id);
  v_total     bigint;
  v_pago      bigint;
  v_taxa      integer;
  v_fechou    boolean := false;
  v_dia       date := privado.dia_de_lancamento(p_data);
  v_cliente   uuid;
  v_pag       uuid;
  v_disp      bigint;
begin
  if not privado.pode_receber_comanda(p_comanda_id) then
    raise exception 'Você não pode receber pagamentos nesta comanda.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.comanda_itens i where i.comanda_id = p_comanda_id and i.removido_em is null) then
    raise exception 'Lance pelo menos um item antes de receber.' using errcode = '22023';
  end if;
  select c.cliente_id into v_cliente
  from public.comandas c join public.clientes cl on cl.id = c.cliente_id
  where c.id = p_comanda_id and cl.removido_em is null;
  if p_forma = 'divida' and v_cliente is null then
    raise exception 'Para deixar em dívida, a comanda precisa ter uma cliente.' using errcode = '22023';
  end if;
  if p_forma = 'credito_cliente' and v_cliente is null then
    raise exception 'Para usar crédito, a comanda precisa ter uma cliente.' using errcode = '22023';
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

  if p_forma = 'credito_cliente' then
    -- Fila por cliente: o mesmo crédito não é usado duas vezes ao mesmo tempo.
    perform 1 from public.clientes where id = v_cliente for update;
    v_disp := privado.credito_disponivel(v_cliente);
    if v_disp < p_valor then
      raise exception 'A cliente tem só R$ % de crédito.', replace(to_char(greatest(v_disp, 0) / 100.0, 'FM999999990.00'), '.', ',') using errcode = '22023';
    end if;
    v_taxa := 0;
  else
    select t.taxa_centesimos into v_taxa
    from public.taxas_cartao t
    where t.salao_id = v_salao and t.forma = p_forma and t.parcelas = coalesce(p_parcelas, 1);
    v_taxa := coalesce(v_taxa, 0);
  end if;

  insert into public.pagamentos (
    salao_id, comanda_id, forma, valor_centavos, parcelas, recebido_centavos, taxa_centesimos, taxa_centavos, data_lancamento)
  values (
    v_salao, p_comanda_id, p_forma, p_valor, coalesce(p_parcelas, 1), p_recebido, v_taxa,
    -- arredonda para o centavo mais próximo, só com números inteiros
    (p_valor * v_taxa + 5000) / 10000,
    v_dia)
  returning id into v_pag;

  if p_forma = 'credito_cliente' then
    insert into public.clientes_saldo (salao_id, cliente_id, tipo, valor_centavos, descricao, data, pagamento_id)
    values (v_salao, v_cliente, 'debito', p_valor, 'Crédito usado na comanda de ' || to_char(v_dia, 'DD/MM/YYYY'), v_dia, v_pag);
  end if;

  if v_pago + p_valor >= v_total then
    update public.comandas set situacao = 'fechada', fechada_em = now(), data_lancamento = v_dia where id = p_comanda_id;
    v_fechou := true;
  end if;

  return jsonb_build_object('fechou', v_fechou, 'falta_centavos', greatest(v_total - v_pago - p_valor, 0), 'pagamento_id', v_pag);
end;
$function$;

-- Receber com valor a mais que vira crédito: paga o que falta da comanda (que fecha) e guarda o resto de crédito.
-- Tudo junto: se uma parte falhar, nada é gravado.
create function public.receber_deixando_credito(
  p_comanda_id uuid,
  p_forma public.forma_pagamento,
  p_valor bigint,      -- o que vai para a comanda (precisa completar o total)
  p_credito bigint,    -- o que passa do total e fica de crédito
  p_parcelas integer default 1,
  p_data date default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_r        jsonb;
  v_salao    uuid;
  v_cliente  uuid;
  v_dia      date;
  v_taxa     integer;
  v_pag      uuid;
begin
  if p_forma not in ('dinheiro', 'pix', 'debito', 'credito_vista', 'credito_parcelado') then
    raise exception 'Valor a mais só vira crédito em dinheiro, Pix ou cartão.' using errcode = '22023';
  end if;
  if p_credito is null or p_credito < 1 or p_credito > 100000000 then
    raise exception 'Informe o valor que fica de crédito.' using errcode = '22023';
  end if;
  select c.salao_id, c.cliente_id into v_salao, v_cliente
  from public.comandas c join public.clientes cl on cl.id = c.cliente_id
  where c.id = p_comanda_id and cl.removido_em is null;
  if v_cliente is null then
    raise exception 'Para deixar crédito, a comanda precisa ter uma cliente.' using errcode = '22023';
  end if;

  v_r := public.registrar_pagamento(p_comanda_id, p_forma, p_valor, p_parcelas, null, p_data);
  if not (v_r ->> 'fechou')::boolean then
    raise exception 'Para deixar crédito, o valor precisa completar o total da comanda.' using errcode = '22023';
  end if;

  v_dia := privado.dia_de_lancamento(p_data);
  select t.taxa_centesimos into v_taxa
  from public.taxas_cartao t
  where t.salao_id = v_salao and t.forma = p_forma and t.parcelas = coalesce(p_parcelas, 1);
  v_taxa := coalesce(v_taxa, 0);

  insert into public.pagamentos (
    salao_id, comanda_id, forma, valor_centavos, parcelas, taxa_centesimos, taxa_centavos, data_lancamento, vira_credito)
  values (v_salao, p_comanda_id, p_forma, p_credito, coalesce(p_parcelas, 1), v_taxa, (p_credito * v_taxa + 5000) / 10000, v_dia, true)
  returning id into v_pag;

  insert into public.clientes_saldo (salao_id, cliente_id, tipo, valor_centavos, descricao, data, pagamento_id)
  values (v_salao, v_cliente, 'credito', p_credito, 'Valor a mais deixado na comanda de ' || to_char(v_dia, 'DD/MM/YYYY'), v_dia, v_pag);

  return v_r || jsonb_build_object('credito_centavos', p_credito);
end;
$$;
revoke all on function public.receber_deixando_credito(uuid, public.forma_pagamento, bigint, bigint, integer, date) from public, anon;
grant execute on function public.receber_deixando_credito(uuid, public.forma_pagamento, bigint, bigint, integer, date) to authenticated;

-- Remover pagamento: desfaz o lançamento automático na ficha. Crédito já usado não sai.
CREATE OR REPLACE FUNCTION public.remover_pagamento(p_pagamento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pag    public.pagamentos;
  v_salao  uuid;
  v_saldo  public.clientes_saldo;
begin
  select * into v_pag from public.pagamentos where id = p_pagamento_id and removido_em is null;
  if v_pag.id is null then
    raise exception 'Pagamento não encontrado.' using errcode = '22023';
  end if;
  v_salao := privado.comanda_aberta(v_pag.comanda_id);
  if coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem remover pagamentos.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;

  select * into v_saldo from public.clientes_saldo s where s.pagamento_id = v_pag.id and s.removido_em is null;
  if v_saldo.id is not null then
    perform 1 from public.clientes where id = v_saldo.cliente_id for update;
    if v_saldo.tipo = 'credito' and privado.credito_disponivel(v_saldo.cliente_id) < v_saldo.valor_centavos then
      raise exception 'Este crédito já foi usado pela cliente. Remova antes o pagamento que usou o crédito.' using errcode = '22023';
    end if;
    update public.clientes_saldo
    set removido_em = now(), removido_por = auth.uid(), motivo_remocao = 'Pagamento removido: ' || btrim(p_motivo)
    where id = v_saldo.id;
  end if;

  update public.pagamentos
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = p_pagamento_id;
end;
$function$;

-- Lançamento automático (de pagamento) só sai removendo o pagamento na comanda.
CREATE OR REPLACE FUNCTION public.remover_saldo_cliente(p_lancamento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.clientes_saldo;
begin
  select * into v from public.clientes_saldo where id = p_lancamento_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o gestor ou a recepção removem lançamentos.' using errcode = '42501';
  end if;
  if v.pagamento_id is not null then
    raise exception 'Este lançamento veio de um pagamento na comanda. Para desfazer, reabra a comanda e remova o pagamento.' using errcode = '22023';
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
$function$;

-- Caixa do dia e relatório: "Crédito da cliente" fica fora do dinheiro que entrou.
CREATE OR REPLACE FUNCTION privado.numeros_caixa(p_salao_id uuid, p_data date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_troco bigint;
  v_formas jsonb;
  v_dinheiro bigint;
  v_retiradas bigint;
  v_reforcos bigint;
  v_comissoes bigint;
  v_vales bigint;
  v_despesas bigint;
  v_cx_pagas bigint;
  v_permutas bigint;
  v_dividas bigint;
  v_dividas_recebidas bigint;
  v_creditos_usados bigint;
  v_creditos_deixados bigint;
begin
  select c.troco_inicial_centavos into v_troco from public.caixas c where c.salao_id = p_salao_id and c.data = p_data;

  select coalesce(jsonb_object_agg(f.forma, f.total), '{}'::jsonb) into v_formas
  from (
    select p.forma, sum(p.valor_centavos)::bigint as total
    from public.pagamentos p
    where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento = p_data
      and p.forma not in ('permuta', 'divida', 'credito_cliente')
    group by p.forma
  ) f;
  v_dinheiro := coalesce((v_formas ->> 'dinheiro')::bigint, 0);

  select coalesce(sum(p.valor_centavos) filter (where p.forma = 'permuta'), 0),
         coalesce(sum(p.valor_centavos) filter (where p.forma = 'divida'), 0),
         coalesce(sum(p.valor_centavos) filter (where p.quita_divida_de is not null), 0),
         coalesce(sum(p.valor_centavos) filter (where p.forma = 'credito_cliente'), 0),
         coalesce(sum(p.valor_centavos) filter (where p.vira_credito), 0)
  into v_permutas, v_dividas, v_dividas_recebidas, v_creditos_usados, v_creditos_deixados
  from public.pagamentos p
  where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento = p_data;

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

  select coalesce(sum(x.repasse_centavos) filter (where x.repasse = 'caixa'), 0) into v_cx_pagas
  from public.caixinhas x
  where x.salao_id = p_salao_id and x.removido_em is null and x.data_lancamento = p_data;

  return jsonb_build_object(
    'troco_inicial', coalesce(v_troco, 0),
    'entradas_por_forma', v_formas,
    'dinheiro_recebido', v_dinheiro,
    'reforcos', v_reforcos,
    'retiradas', v_retiradas,
    'comissoes_dinheiro', v_comissoes,
    'vales_dinheiro', v_vales,
    'despesas_dinheiro', v_despesas,
    'caixinhas_pagas', v_cx_pagas,
    'permutas', v_permutas,
    'dividas', v_dividas,
    'dividas_recebidas', v_dividas_recebidas,
    'creditos_usados', v_creditos_usados,
    'creditos_deixados', v_creditos_deixados,
    'esperado_dinheiro', coalesce(v_troco, 0) + v_dinheiro + v_reforcos - v_retiradas - v_comissoes - v_vales - v_despesas - v_cx_pagas
  );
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
      where co.salao_id = p_salao_id and co.pagamento_id is null and co.criado_em >= v_ini and co.criado_em < v_fim), 0)
  );
end;
$function$;
