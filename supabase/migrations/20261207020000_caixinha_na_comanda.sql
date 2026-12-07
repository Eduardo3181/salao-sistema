-- Caixinha dentro da comanda (pedido da dona, 07/12/2026):
--  * a caixinha é lançada ANTES de receber, sem forma de pagamento: só "para quem" e "quanto";
--  * ela entra no total da comanda, e a cliente paga tudo junto em "Receber pagamento";
--  * só dá para lançar ou remover com a comanda aberta;
--  * quando a comanda fecha, cada caixinha ganha o dia de lançamento da comanda, a regra do salão
--    (quem paga a taxa e como repassa) e, se for paga junto com a comissão, vira lançamento no extrato;
--  * taxa do cartão sobre a caixinha: proporcional ao que foi pago no cartão naquela comanda
--    (ex.: comanda de R$ 110 com R$ 4 de taxa e R$ 10 de caixinha -> taxa da caixinha R$ 0,36).
--    Só desconta da pessoa se o dono escolheu "profissional paga a taxa";
--  * reabrir a comanda desfaz o lançamento da caixinha (volta a ser recalculada ao fechar de novo);
--  * continua fora do faturamento (serviços e produtos); o dinheiro entra junto com os pagamentos.
-- A tabela estava vazia quando esta migração foi escrita.

alter table public.caixinhas drop column forma;      -- leva junto as regras de parcelas
alter table public.caixinhas drop column parcelas;
alter table public.caixinhas alter column data_lancamento drop not null;
alter table public.caixinhas alter column quem_paga_taxa drop not null;
alter table public.caixinhas alter column repasse drop not null;
alter table public.caixinhas alter column repasse_centavos drop not null;
comment on table public.caixinhas is 'Caixinhas (gorjetas) lançadas na comanda; entram no total a pagar, mas não são venda do salão. A regra (taxa e repasse) é gravada quando a comanda fecha.';

-- ---------------------------------------------------------------------------
-- Total da comanda: itens - desconto (nunca abaixo de zero) + caixinhas.
-- ---------------------------------------------------------------------------
create or replace function privado.total_comanda(p_comanda_id uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select (
    greatest(
      coalesce((select sum(i.total_centavos) from public.comanda_itens i
                where i.comanda_id = p_comanda_id and i.removido_em is null), 0)
      - (select c.desconto_centavos from public.comandas c where c.id = p_comanda_id),
      0)
    + coalesce((select sum(x.valor_centavos) from public.caixinhas x
                where x.comanda_id = p_comanda_id and x.removido_em is null), 0)
  )::bigint;
$$;

-- ---------------------------------------------------------------------------
-- Porta: lançar caixinha (comanda aberta; quem pode receber na comanda).
-- ---------------------------------------------------------------------------
drop function public.registrar_caixinha(uuid, uuid, public.forma_pagamento, bigint, integer, date);
create function public.registrar_caixinha(p_comanda_id uuid, p_profissional_id uuid, p_valor bigint)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_salao uuid := privado.comanda_aberta(p_comanda_id);
  v_id    uuid;
begin
  if not privado.pode_receber_comanda(p_comanda_id) then
    raise exception 'Você não pode lançar caixinha nesta comanda.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profissionais p where p.id = p_profissional_id and p.salao_id = v_salao and p.ativo) then
    raise exception 'Escolha para quem é a caixinha.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 or p_valor > 100000000 then
    raise exception 'Informe o valor da caixinha.' using errcode = '22023';
  end if;
  insert into public.caixinhas (salao_id, comanda_id, profissional_id, valor_centavos)
  values (v_salao, p_comanda_id, p_profissional_id, p_valor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.registrar_caixinha(uuid, uuid, bigint) from public, anon;
grant execute on function public.registrar_caixinha(uuid, uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Porta: remover caixinha (comanda aberta; dono e recepção, com motivo).
-- ---------------------------------------------------------------------------
create or replace function public.remover_caixinha(p_caixinha_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.caixinhas;
begin
  select * into v from public.caixinhas where id = p_caixinha_id;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o dono podem remover caixinhas.' using errcode = '42501';
  end if;
  perform 1 from public.comandas c where c.id = v.comanda_id and c.situacao = 'aberta' for update;
  if not found then
    raise exception 'Para remover a caixinha, reabra a comanda.' using errcode = '22023';
  end if;
  select * into v from public.caixinhas where id = p_caixinha_id for update;
  if v.removido_em is not null then
    raise exception 'Esta caixinha já foi removida.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  if privado.pago_comanda(v.comanda_id) > privado.total_comanda(v.comanda_id) - v.valor_centavos then
    raise exception 'A cliente já pagou contando com esta caixinha. Remova um pagamento antes.' using errcode = '22023';
  end if;
  update public.caixinhas
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = v.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ao fechar a comanda (recebendo o último pagamento ou pelo botão Fechar):
-- grava a regra de cada caixinha e, se for o caso, o lançamento no extrato.
-- ---------------------------------------------------------------------------
create function privado.lancar_caixinhas()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_quem     public.caixinha_taxa;
  v_repasse  public.caixinha_repasse;
  v_pago     bigint;
  v_taxas    bigint;
  v_quando   timestamptz;
  x          public.caixinhas;
  v_taxa_c   bigint;
  v_valor_r  bigint;
  v_tipo     public.papel_comissao;
begin
  if not exists (select 1 from public.caixinhas c where c.comanda_id = new.id and c.removido_em is null) then
    return new;
  end if;

  select c.caixinha_taxa, c.caixinha_repasse into v_quem, v_repasse
  from public.configuracao_comissao c where c.salao_id = new.salao_id;
  v_quem := coalesce(v_quem, 'salao');
  v_repasse := coalesce(v_repasse, 'comissao');

  select coalesce(sum(p.valor_centavos), 0), coalesce(sum(p.taxa_centavos), 0) into v_pago, v_taxas
  from public.pagamentos p where p.comanda_id = new.id and p.removido_em is null;

  v_quando := case
    when new.data_lancamento is not null and new.data_lancamento < privado.hoje_brasilia()
      then privado.inicio_dia(new.data_lancamento) + interval '12 hours'
    else now()
  end;

  for x in select * from public.caixinhas c where c.comanda_id = new.id and c.removido_em is null for update loop
    -- parte da taxa do cartão que cabe à caixinha, arredondada ao centavo
    v_taxa_c := case when v_pago > 0 then (x.valor_centavos * v_taxas + v_pago / 2) / v_pago else 0 end;
    v_taxa_c := least(v_taxa_c, x.valor_centavos);
    v_valor_r := case when v_quem = 'profissional' then x.valor_centavos - v_taxa_c else x.valor_centavos end;

    update public.caixinhas
    set data_lancamento = coalesce(new.data_lancamento, privado.hoje_brasilia()),
        taxa_centesimos = case when x.valor_centavos > 0 then ((v_taxa_c * 10000 + x.valor_centavos / 2) / x.valor_centavos)::integer else 0 end,
        taxa_centavos = v_taxa_c, quem_paga_taxa = v_quem, repasse = v_repasse, repasse_centavos = v_valor_r
    where id = x.id;

    if v_repasse = 'comissao' and v_valor_r > 0 then
      select p.tipo::text::public.papel_comissao into v_tipo from public.profissionais p where p.id = x.profissional_id;
      insert into public.comissoes (salao_id, comanda_id, item_id, caixinha_id, profissional_id, papel, valor_centavos, snapshot, criado_em)
      values (
        new.salao_id, new.id, null, x.id, x.profissional_id, v_tipo, v_valor_r,
        jsonb_build_object(
          'tipo', 'caixinha', 'valorCentavos', x.valor_centavos, 'quemPagaTaxa', v_quem,
          'resultado', jsonb_build_object('taxaDescontadaCentavos', case when v_quem = 'profissional' then v_taxa_c else 0 end)),
        v_quando);
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function privado.lancar_caixinhas() from public;

create trigger lancar_caixinhas_ao_fechar
  after update of situacao on public.comandas
  for each row
  when (old.situacao = 'aberta' and new.situacao = 'fechada')
  execute function privado.lancar_caixinhas();

-- Reabrir: desfaz as comissões dos itens e das caixinhas; a caixinha volta a ficar "sem regra" até fechar de novo.
create or replace function privado.estornar_comissoes(p_comanda_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.comissoes (salao_id, comanda_id, item_id, caixinha_id, profissional_id, papel, valor_centavos, estorno_de, snapshot)
  select c.salao_id, c.comanda_id, c.item_id, c.caixinha_id, c.profissional_id, c.papel, -c.valor_centavos, c.id, c.snapshot
  from public.comissoes c
  where c.comanda_id = p_comanda_id
    and c.estorno_de is null
    and not exists (select 1 from public.comissoes e where e.estorno_de = c.id);
  update public.caixinhas
  set data_lancamento = null, taxa_centesimos = 0, taxa_centavos = 0, quem_paga_taxa = null, repasse = null, repasse_centavos = null
  where comanda_id = p_comanda_id and removido_em is null;
  update public.comandas set comissao_calculada_em = null where id = p_comanda_id;
$$;

-- ---------------------------------------------------------------------------
-- Caixa do dia: o dinheiro da caixinha já entra pelos pagamentos; só a caixinha repassada pelo caixa sai.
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
    'esperado_dinheiro', coalesce(v_troco, 0) + v_dinheiro + v_reforcos - v_retiradas - v_comissoes - v_vales - v_despesas - v_cx_pagas
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Relatório: as caixinhas já estão nas entradas (a cliente pagou junto). Saem do resultado quando
-- são repassadas (junto com a comissão, em "comissões pagas", ou pelo caixa). A taxa do cartão
-- já está em "taxas do cartão". "caixinhas_recebidas" e "caixinhas_taxas" são só informativos.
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
