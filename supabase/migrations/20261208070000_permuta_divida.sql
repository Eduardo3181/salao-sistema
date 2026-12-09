-- Permuta e Dívida no pagamento da comanda (decisões da dona, 08/12/2026):
--  * PERMUTA: troca de serviço, não entra dinheiro. Fica fora do caixa e do "Entrou" dos relatórios;
--    aparece numa linha à parte. Não gera comissão (a parte paga em permuta sai da base da comissão).
--  * DÍVIDA: a cliente fica devendo. Só com cliente na comanda. A comanda fecha normalmente e a dívida
--    aparece na ficha da cliente (aba Crédito / débito). Fica fora do caixa e do "Entrou".
--    A comissão da parte em dívida só vale quando a cliente pagar.
--  * Quando a cliente paga a dívida (botão "Receber" na ficha), o valor entra no caixa do dia, com a forma
--    escolhida (e a taxa do cartão, se houver), e libera a comissão daquela parte.
--  * O recebimento da dívida é guardado como um pagamento da comanda original, marcado com
--    "quita_divida_de" (qual dívida ele paga). Ele não conta para pagar a comanda (que já foi paga
--    com a dívida); conta só como dinheiro que entrou no dia.
-- Valores em centavos (bigint).

-- ---------------------------------------------------------------------------
-- Pagamentos: recebimento de dívida
-- ---------------------------------------------------------------------------
alter table public.pagamentos add column quita_divida_de uuid references public.pagamentos (id);
alter table public.pagamentos add column comissao_calculada_em timestamptz; -- só nos recebimentos de dívida
alter table public.pagamentos add constraint pagamentos_quitacao_forma
  check (quita_divida_de is null or forma not in ('permuta', 'divida'));
alter table public.pagamentos add constraint pagamentos_sem_troco_fora_dinheiro
  check (forma not in ('permuta', 'divida') or (recebido_centavos is null and parcelas = 1));
create index pagamentos_quitacao_idx on public.pagamentos (quita_divida_de) where quita_divida_de is not null;
comment on column public.pagamentos.quita_divida_de is
  'Preenchido quando este pagamento é a cliente pagando uma dívida (aponta para o pagamento em Dívida).';
comment on column public.pagamentos.comissao_calculada_em is
  'Nos recebimentos de dívida: quando a comissão daquela parte foi liberada. Nulo = pendente.';
grant select (quita_divida_de, comissao_calculada_em) on public.pagamentos to authenticated;

-- Comissão liberada por um recebimento de dívida.
alter table public.comissoes add column quitacao_id uuid references public.pagamentos (id);
create index comissoes_quitacao_idx on public.comissoes (quitacao_id) where quitacao_id is not null;
comment on column public.comissoes.quitacao_id is 'Comissão liberada quando a cliente pagou a dívida (o recebimento).';

-- ---------------------------------------------------------------------------
-- O que já foi pago na comanda: recebimento de dívida não conta (a dívida já contou).
-- ---------------------------------------------------------------------------
create or replace function privado.pago_comanda(p_comanda_id uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(p.valor_centavos), 0)::bigint
  from public.pagamentos p
  where p.comanda_id = p_comanda_id and p.removido_em is null and p.quita_divida_de is null;
$$;

-- Total da comanda para o cálculo da comissão (só o servidor).
create function public.total_comanda_servidor(p_comanda_id uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select privado.total_comanda(p_comanda_id);
$$;
revoke all on function public.total_comanda_servidor(uuid) from public, anon, authenticated;
grant execute on function public.total_comanda_servidor(uuid) to service_role;

-- Quanto de uma dívida já foi pago.
create function privado.quitado_divida(p_divida_id uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(p.valor_centavos), 0)::bigint
  from public.pagamentos p
  where p.quita_divida_de = p_divida_id and p.removido_em is null;
$$;
revoke all on function privado.quitado_divida(uuid) from public;

-- ---------------------------------------------------------------------------
-- Receber pagamento: dívida só com cliente na comanda.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_pagamento(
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
  if p_forma = 'divida' and not exists (
    select 1 from public.comandas c join public.clientes cl on cl.id = c.cliente_id
    where c.id = p_comanda_id and cl.removido_em is null) then
    raise exception 'Para deixar em dívida, a comanda precisa ter uma cliente.' using errcode = '22023';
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

-- ---------------------------------------------------------------------------
-- Reabrir: não dá se a cliente já pagou parte da dívida desta comanda.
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
  if exists (select 1 from public.pagamentos p
             where p.comanda_id = p_comanda_id and p.quita_divida_de is not null and p.removido_em is null) then
    raise exception 'A cliente já pagou parte da dívida desta comanda. Para reabrir, remova antes esse recebimento na ficha da cliente.'
      using errcode = '22023';
  end if;
  perform privado.estornar_comissoes(p_comanda_id);
  update public.comandas
  set situacao = 'aberta', fechada_em = null, data_lancamento = null, reaberta_em = now(), motivo_reabertura = btrim(p_motivo)
  where id = p_comanda_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Dívidas da cliente (comandas fechadas), com quanto já pagou e quanto falta.
-- Vê: dono, recepção e profissionais (como a aba Crédito / débito).
-- ---------------------------------------------------------------------------
create function public.dividas_cliente(p_cliente_id uuid)
returns table(pagamento_id uuid, comanda_id uuid, data date, valor_centavos bigint, pago_centavos bigint, falta_centavos bigint)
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
  select p.id, p.comanda_id, coalesce(cm.data_lancamento, p.data_lancamento), p.valor_centavos,
         privado.quitado_divida(p.id), p.valor_centavos - privado.quitado_divida(p.id)
  from public.pagamentos p
  join public.comandas cm on cm.id = p.comanda_id
  where cm.salao_id = v_salao and cm.cliente_id = p_cliente_id and cm.situacao = 'fechada'
    and p.forma = 'divida' and p.removido_em is null
  order by coalesce(cm.data_lancamento, p.data_lancamento), p.criado_em;
end;
$$;
revoke all on function public.dividas_cliente(uuid) from public, anon;
grant execute on function public.dividas_cliente(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Porta: a cliente paga a dívida (dono e recepção). Abate primeiro a dívida mais antiga.
-- Entra no caixa de hoje, com a forma escolhida. Devolve os recebimentos criados
-- (o servidor libera a comissão de cada um em seguida).
-- ---------------------------------------------------------------------------
create function public.receber_divida_cliente(
  p_cliente_id uuid,
  p_forma public.forma_pagamento,
  p_valor bigint,
  p_parcelas integer default 1,
  p_recebido bigint default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_cli    public.clientes;
  v_falta  bigint;
  v_resto  bigint;
  v_parte  bigint;
  v_taxa   integer;
  v_hoje   date := privado.hoje_brasilia();
  v_ids    uuid[] := '{}';
  v_id     uuid;
  v_ultimo uuid;
  d        record;
begin
  select * into v_cli from public.clientes where id = p_cliente_id;
  if v_cli.id is null or coalesce(privado.perfil_no_salao(v_cli.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o dono ou a recepção recebem dívidas.' using errcode = '42501';
  end if;
  if p_forma is null or p_forma in ('permuta', 'divida') then
    raise exception 'Escolha como a cliente está pagando.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 then
    raise exception 'Informe o valor.' using errcode = '22023';
  end if;
  if p_forma <> 'dinheiro' and p_recebido is not null then
    raise exception 'Troco só no dinheiro.' using errcode = '22023';
  end if;
  if p_recebido is not null and p_recebido < p_valor then
    raise exception 'O valor entregue é menor que o valor a pagar.' using errcode = '22023';
  end if;
  if p_forma = 'credito_parcelado' and (p_parcelas is null or p_parcelas not between 2 and 24) then
    raise exception 'Escolha de 2 a 24 parcelas.' using errcode = '22023';
  end if;
  if p_forma <> 'credito_parcelado' and coalesce(p_parcelas, 1) <> 1 then
    raise exception 'Parcelas só no crédito parcelado.' using errcode = '22023';
  end if;

  -- Trava as dívidas desta cliente para dois recebimentos ao mesmo tempo não passarem do que falta.
  perform 1 from public.pagamentos p
  join public.comandas cm on cm.id = p.comanda_id
  where cm.salao_id = v_cli.salao_id and cm.cliente_id = v_cli.id and p.forma = 'divida' and p.removido_em is null
  for update of p;

  select coalesce(sum(x.falta_centavos), 0) into v_falta from public.dividas_cliente(v_cli.id) x;
  if v_falta = 0 then
    raise exception 'Esta cliente não tem dívida para pagar.' using errcode = '22023';
  end if;
  if p_valor > v_falta then
    raise exception 'O valor é maior do que a dívida (%). No dinheiro, informe quanto a cliente entregou para calcular o troco.',
      to_char(v_falta / 100.0, 'FM999G999G990D00') using errcode = '22023';
  end if;

  select t.taxa_centesimos into v_taxa
  from public.taxas_cartao t
  where t.salao_id = v_cli.salao_id and t.forma = p_forma and t.parcelas = coalesce(p_parcelas, 1);
  v_taxa := coalesce(v_taxa, 0);

  v_resto := p_valor;
  for d in select * from public.dividas_cliente(v_cli.id) x where x.falta_centavos > 0 loop
    exit when v_resto = 0;
    v_parte := least(v_resto, d.falta_centavos);
    insert into public.pagamentos (
      salao_id, comanda_id, forma, valor_centavos, parcelas, taxa_centesimos, taxa_centavos, data_lancamento, quita_divida_de)
    values (
      v_cli.salao_id, d.comanda_id, p_forma, v_parte, coalesce(p_parcelas, 1), v_taxa,
      (v_parte * v_taxa + 5000) / 10000, v_hoje, d.pagamento_id)
    returning id into v_id;
    v_ids := v_ids || v_id;
    v_ultimo := v_id;
    v_resto := v_resto - v_parte;
  end loop;

  -- O troco fica registrado no último recebimento.
  if p_recebido is not null and p_recebido > p_valor then
    update public.pagamentos
    set recebido_centavos = valor_centavos + (p_recebido - p_valor)
    where id = v_ultimo;
  end if;

  return jsonb_build_object(
    'recebimentos', to_jsonb(v_ids),
    'troco_centavos', coalesce(p_recebido - p_valor, 0),
    'falta_centavos', v_falta - p_valor);
end;
$$;
revoke all on function public.receber_divida_cliente(uuid, public.forma_pagamento, bigint, integer, bigint) from public, anon;
grant execute on function public.receber_divida_cliente(uuid, public.forma_pagamento, bigint, integer, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Porta: desfazer um recebimento de dívida lançado errado (dono e recepção, com motivo).
-- A dívida volta a ficar em aberto e a comissão liberada por ele é desfeita (estorno).
-- ---------------------------------------------------------------------------
create function public.remover_recebimento_divida(p_pagamento_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.pagamentos;
begin
  select * into v from public.pagamentos where id = p_pagamento_id for update;
  if v.id is null or v.quita_divida_de is null
     or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o dono ou a recepção desfazem recebimentos de dívida.' using errcode = '42501';
  end if;
  if v.removido_em is not null then
    raise exception 'Este recebimento já foi desfeito.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  insert into public.comissoes (salao_id, comanda_id, item_id, caixinha_id, profissional_id, papel, valor_centavos, estorno_de, snapshot, quitacao_id)
  select c.salao_id, c.comanda_id, c.item_id, c.caixinha_id, c.profissional_id, c.papel, -c.valor_centavos, c.id, c.snapshot, c.quitacao_id
  from public.comissoes c
  where c.quitacao_id = v.id
    and c.estorno_de is null
    and not exists (select 1 from public.comissoes e where e.estorno_de = c.id);
  update public.pagamentos
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = v.id;
end;
$$;
revoke all on function public.remover_recebimento_divida(uuid, text) from public, anon;
grant execute on function public.remover_recebimento_divida(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Gravação da comissão liberada por um recebimento de dívida (só o servidor, com a chave secreta).
-- p_lancamentos: [{item_id, profissional_id, papel, valor_centavos, snapshot}]
-- ---------------------------------------------------------------------------
create function public.gravar_comissoes_quitacao(p_quitacao_id uuid, p_lancamentos jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v      public.pagamentos;
  v_cm   public.comandas;
  v_item public.comanda_itens;
  x      jsonb;
begin
  select * into v from public.pagamentos where id = p_quitacao_id for update;
  if v.id is null or v.quita_divida_de is null then
    raise exception 'Recebimento de dívida não encontrado.' using errcode = '22023';
  end if;
  if v.removido_em is not null then
    return false; -- desfeito enquanto calculava
  end if;
  if v.comissao_calculada_em is not null then
    return true; -- já liberada
  end if;
  select * into v_cm from public.comandas where id = v.comanda_id;
  if v_cm.situacao <> 'fechada' or v_cm.comissao_calculada_em is null then
    return false; -- a comissão da comanda ainda não foi calculada: tenta de novo depois
  end if;

  for x in select * from jsonb_array_elements(coalesce(p_lancamentos, '[]'::jsonb)) loop
    select * into v_item from public.comanda_itens
    where id = (x ->> 'item_id')::uuid and comanda_id = v.comanda_id and removido_em is null;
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
    if (x ->> 'valor_centavos')::bigint < 1 then
      raise exception 'Valor de comissão inválido.' using errcode = '22023';
    end if;
    insert into public.comissoes (salao_id, comanda_id, item_id, profissional_id, papel, valor_centavos, snapshot, quitacao_id)
    values (v.salao_id, v.comanda_id, v_item.id, (x ->> 'profissional_id')::uuid,
            (x ->> 'papel')::public.papel_comissao, (x ->> 'valor_centavos')::bigint, x -> 'snapshot', v.id);
  end loop;

  update public.pagamentos set comissao_calculada_em = now() where id = v.id;
  return true;
end;
$$;
revoke all on function public.gravar_comissoes_quitacao(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.gravar_comissoes_quitacao(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Caixa do dia: permuta e dívida não são dinheiro que entrou; ficam à parte.
-- O recebimento de dívida entra na forma em que a cliente pagou.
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
  v_cx_pagas bigint;
  v_permutas bigint;
  v_dividas bigint;
  v_dividas_recebidas bigint;
begin
  select c.troco_inicial_centavos into v_troco from public.caixas c where c.salao_id = p_salao_id and c.data = p_data;

  select coalesce(jsonb_object_agg(f.forma, f.total), '{}'::jsonb) into v_formas
  from (
    select p.forma, sum(p.valor_centavos)::bigint as total
    from public.pagamentos p
    where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento = p_data
      and p.forma not in ('permuta', 'divida')
    group by p.forma
  ) f;
  v_dinheiro := coalesce((v_formas ->> 'dinheiro')::bigint, 0);

  select coalesce(sum(p.valor_centavos) filter (where p.forma = 'permuta'), 0),
         coalesce(sum(p.valor_centavos) filter (where p.forma = 'divida'), 0),
         coalesce(sum(p.valor_centavos) filter (where p.quita_divida_de is not null), 0)
  into v_permutas, v_dividas, v_dividas_recebidas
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
    'esperado_dinheiro', coalesce(v_troco, 0) + v_dinheiro + v_reforcos - v_retiradas - v_comissoes - v_vales - v_despesas - v_cx_pagas
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Relatório: permuta e dívida fora do "Entrou" e do "Recebido por forma"; aparecem à parte.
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
  v_cx_recebidas bigint;
  v_cx_taxas bigint;
  v_cx_pagas_caixa bigint;
  v_cx_qtd bigint;
  v_permutas bigint;
  v_permutas_qtd bigint;
  v_dividas bigint;
  v_dividas_qtd bigint;
  v_dividas_recebidas bigint;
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
  where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento between p_de and p_ate
    and p.forma not in ('permuta', 'divida');

  select coalesce(sum(p.valor_centavos) filter (where p.forma = 'permuta'), 0), count(*) filter (where p.forma = 'permuta'),
         coalesce(sum(p.valor_centavos) filter (where p.forma = 'divida'), 0), count(*) filter (where p.forma = 'divida'),
         coalesce(sum(p.valor_centavos) filter (where p.quita_divida_de is not null), 0)
  into v_permutas, v_permutas_qtd, v_dividas, v_dividas_qtd, v_dividas_recebidas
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
          and p.forma not in ('permuta', 'divida')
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
$$;
