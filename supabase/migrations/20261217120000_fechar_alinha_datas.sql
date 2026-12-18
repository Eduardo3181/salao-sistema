-- Correção pedida pela dona (17/12/2026), depois de achar diferenças no caixa de vários dias de dezembro:
-- * Ao FECHAR a comanda (pelo último pagamento ou pelo botão "Fechar comanda"), os pagamentos e as caixinhas dela
--   passam para o mesmo dia de lançamento da comanda. Antes, reabrir e fechar com outro dia mudava só a comanda,
--   e o dinheiro continuava contando no caixa do dia antigo.
--   (Recebimento de dívida feito depois, pela ficha, continua no dia em que a cliente pagou.)
-- * "Fechar comanda" não fecha mais se ela recebeu MAIS do que o total (ex.: um serviço ficou mais barato depois de pago).

create function privado.alinhar_dia_comanda(p_comanda_id uuid, p_dia date)
returns void
language sql security definer set search_path = ''
as $$
  update public.pagamentos p set data_lancamento = p_dia
  where p.comanda_id = p_comanda_id and p.removido_em is null and p.quita_divida_de is null and p.data_lancamento is distinct from p_dia;
  update public.caixinhas x set data_lancamento = p_dia
  where x.comanda_id = p_comanda_id and x.removido_em is null and x.data_lancamento is distinct from p_dia;
$$;
revoke all on function privado.alinhar_dia_comanda(uuid, date) from public;

CREATE OR REPLACE FUNCTION public.registrar_pagamento(p_comanda_id uuid, p_forma forma_pagamento, p_valor bigint, p_parcelas integer DEFAULT 1, p_recebido bigint DEFAULT NULL::bigint, p_data date DEFAULT NULL::date)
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
    perform privado.alinhar_dia_comanda(p_comanda_id, v_dia);
    v_fechou := true;
  end if;

  return jsonb_build_object('fechou', v_fechou, 'falta_centavos', greatest(v_total - v_pago - p_valor, 0), 'pagamento_id', v_pag);
end;
$function$;

CREATE OR REPLACE FUNCTION public.fechar_comanda(p_comanda_id uuid, p_data date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Recebido a mais que o total (ex.: um serviço ficou mais barato depois do pagamento): não fecha calado.
  if privado.pago_comanda(p_comanda_id) > privado.total_comanda(p_comanda_id) then
    raise exception 'Esta comanda recebeu R$ % a mais que o total. Remova o pagamento e receba de novo com o valor certo (ou deixe o valor a mais de crédito para a cliente).',
      replace(to_char((privado.pago_comanda(p_comanda_id) - privado.total_comanda(p_comanda_id)) / 100.0, 'FM999999990.00'), '.', ',')
      using errcode = '22023';
  end if;
  v_dia := privado.dia_de_lancamento(coalesce(
    p_data,
    (select max(p.data_lancamento) from public.pagamentos p where p.comanda_id = p_comanda_id and p.removido_em is null)));
  update public.comandas set situacao = 'fechada', fechada_em = now(), data_lancamento = v_dia where id = p_comanda_id;
  perform privado.alinhar_dia_comanda(p_comanda_id, v_dia);
end;
$function$;
