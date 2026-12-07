-- Caixinha (gorjeta) para profissionais e assistentes (decisões da dona, 07/12/2026):
--  * a cliente dá a caixinha junto com a conta (dinheiro, pix ou cartão) e diz para quem é;
--  * taxa do cartão sobre a caixinha: o dono escolhe nas Configurações quem paga
--    ("salao", o padrão, ou "profissional", que recebe a caixinha menos a taxa);
--  * repasse: o dono escolhe se a caixinha vai para o extrato e é paga junto com a comissão
--    ("comissao", o padrão) ou se sai do caixa em dinheiro no mesmo dia ("caixa");
--  * não é venda do salão: fica fora do faturamento e da comissão, numa linha "Caixinhas" à parte.
-- Cada caixinha guarda a regra usada (taxa e repasse) no dia em que foi lançada.
-- Valores em centavos (bigint). Gravação só pelas portas (funções) abaixo.

create type public.caixinha_taxa as enum ('salao', 'profissional');
create type public.caixinha_repasse as enum ('comissao', 'caixa');

alter table public.configuracao_comissao
  add column caixinha_taxa public.caixinha_taxa not null default 'salao',
  add column caixinha_repasse public.caixinha_repasse not null default 'comissao';
grant insert (caixinha_taxa, caixinha_repasse) on public.configuracao_comissao to authenticated;
grant update (caixinha_taxa, caixinha_repasse) on public.configuracao_comissao to authenticated;

create table public.caixinhas (
  id                uuid primary key default gen_random_uuid(),
  salao_id          uuid not null references public.saloes (id),
  comanda_id        uuid not null,
  profissional_id   uuid not null, -- quem recebe (profissional ou assistente)
  forma             public.forma_pagamento not null,
  parcelas          integer not null default 1,
  valor_centavos    bigint not null check (valor_centavos between 1 and 100000000), -- o que a cliente deu
  taxa_centesimos   integer not null default 0 check (taxa_centesimos between 0 and 10000),
  taxa_centavos     bigint not null default 0 check (taxa_centavos >= 0),
  quem_paga_taxa    public.caixinha_taxa not null,
  repasse           public.caixinha_repasse not null,
  repasse_centavos  bigint not null check (repasse_centavos >= 0), -- o que vai para a pessoa
  data_lancamento   date not null,
  criado_por        uuid default auth.uid(),
  criado_em         timestamptz not null default now(),
  removido_em       timestamptz,
  removido_por      uuid,
  motivo_remocao    text check (char_length(motivo_remocao) <= 200),
  unique (salao_id, id),
  foreign key (salao_id, comanda_id) references public.comandas (salao_id, id),
  foreign key (salao_id, profissional_id) references public.profissionais (salao_id, id),
  check ((forma = 'credito_parcelado') = (parcelas between 2 and 24)),
  check (forma = 'credito_parcelado' or parcelas = 1),
  check (repasse_centavos <= valor_centavos),
  check ((removido_em is null) = (motivo_remocao is null))
);
create index caixinhas_comanda_idx on public.caixinhas (comanda_id);
create index caixinhas_dia_idx on public.caixinhas (salao_id, data_lancamento);
comment on table public.caixinhas is 'Caixinhas (gorjetas) dadas junto com a conta. Não são venda do salão. Removida fica marcada com motivo.';

create trigger auditar_caixinhas after insert or update on public.caixinhas
  for each row execute function privado.auditar('salao_id');

alter table public.caixinhas enable row level security;
revoke all on public.caixinhas from anon, authenticated;
grant select on public.caixinhas to authenticated;
-- Dono e recepção veem todas; profissional e assistente só as próprias.
create policy "vê as caixinhas que pode" on public.caixinhas
  for select to authenticated
  using (
    salao_id in (select privado.saloes_do_usuario())
    and (
      privado.perfil_no_salao(salao_id) in ('dono', 'recepcao')
      or profissional_id = privado.meu_profissional_id(salao_id)
    )
  );

-- Caixinha paga junto com a comissão: vira um lançamento no extrato (sem item da comanda).
alter table public.comissoes alter column item_id drop not null;
alter table public.comissoes add column caixinha_id uuid;
alter table public.comissoes
  add constraint comissoes_caixinha_fk foreign key (salao_id, caixinha_id) references public.caixinhas (salao_id, id),
  add constraint comissoes_item_ou_caixinha check ((item_id is null) <> (caixinha_id is null));
create index comissoes_caixinha_idx on public.comissoes (caixinha_id) where caixinha_id is not null;

-- Reabrir a comanda desfaz só as comissões dos itens; a caixinha continua valendo.
create or replace function privado.estornar_comissoes(p_comanda_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.comissoes (salao_id, comanda_id, item_id, profissional_id, papel, valor_centavos, estorno_de, snapshot)
  select c.salao_id, c.comanda_id, c.item_id, c.profissional_id, c.papel, -c.valor_centavos, c.id, c.snapshot
  from public.comissoes c
  where c.comanda_id = p_comanda_id
    and c.caixinha_id is null
    and c.estorno_de is null
    and not exists (select 1 from public.comissoes e where e.estorno_de = c.id);
  update public.comandas set comissao_calculada_em = null where id = p_comanda_id;
$$;

-- ---------------------------------------------------------------------------
-- Porta: lançar caixinha (dono e recepção; profissional só se puder receber na comanda)
-- ---------------------------------------------------------------------------
create function public.registrar_caixinha(
  p_comanda_id uuid,
  p_profissional_id uuid,
  p_forma public.forma_pagamento,
  p_valor bigint,
  p_parcelas integer default 1,
  p_data date default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_com      public.comandas;
  v_prof     public.profissionais;
  v_taxa     integer;
  v_taxa_c   bigint;
  v_quem     public.caixinha_taxa;
  v_repasse  public.caixinha_repasse;
  v_valor_r  bigint;
  v_dia      date := privado.dia_de_lancamento(p_data);
  v_id       uuid;
begin
  select * into v_com from public.comandas where id = p_comanda_id;
  if v_com.id is null or not privado.pode_ver_comanda(v_com.id) then
    raise exception 'Comanda não encontrada.' using errcode = '42501';
  end if;
  if not privado.pode_receber_comanda(v_com.id) then
    raise exception 'Você não pode receber pagamentos nesta comanda.' using errcode = '42501';
  end if;
  if v_com.situacao = 'cancelada' then
    raise exception 'Esta comanda foi cancelada.' using errcode = '22023';
  end if;
  select * into v_prof from public.profissionais where id = p_profissional_id and salao_id = v_com.salao_id and ativo;
  if v_prof.id is null then
    raise exception 'Escolha para quem é a caixinha.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 or p_valor > 100000000 then
    raise exception 'Informe o valor da caixinha.' using errcode = '22023';
  end if;
  if p_forma = 'credito_parcelado' and (p_parcelas is null or p_parcelas not between 2 and 24) then
    raise exception 'Escolha de 2 a 24 parcelas.' using errcode = '22023';
  end if;
  if p_forma <> 'credito_parcelado' and coalesce(p_parcelas, 1) <> 1 then
    raise exception 'Parcelas só no crédito parcelado.' using errcode = '22023';
  end if;

  select coalesce(t.taxa_centesimos, 0) into v_taxa
  from public.taxas_cartao t
  where t.salao_id = v_com.salao_id and t.forma = p_forma and t.parcelas = coalesce(p_parcelas, 1);
  v_taxa := coalesce(v_taxa, 0);
  v_taxa_c := (p_valor * v_taxa + 5000) / 10000;

  select coalesce(c.caixinha_taxa, 'salao'), coalesce(c.caixinha_repasse, 'comissao') into v_quem, v_repasse
  from public.configuracao_comissao c where c.salao_id = v_com.salao_id;
  v_quem := coalesce(v_quem, 'salao');
  v_repasse := coalesce(v_repasse, 'comissao');
  v_valor_r := case when v_quem = 'profissional' then p_valor - v_taxa_c else p_valor end;

  insert into public.caixinhas (
    salao_id, comanda_id, profissional_id, forma, parcelas, valor_centavos, taxa_centesimos, taxa_centavos,
    quem_paga_taxa, repasse, repasse_centavos, data_lancamento)
  values (
    v_com.salao_id, v_com.id, v_prof.id, p_forma, coalesce(p_parcelas, 1), p_valor, v_taxa, v_taxa_c,
    v_quem, v_repasse, v_valor_r, v_dia)
  returning id into v_id;

  if v_repasse = 'comissao' and v_valor_r > 0 then
    insert into public.comissoes (salao_id, comanda_id, item_id, caixinha_id, profissional_id, papel, valor_centavos, snapshot, criado_em)
    values (
      v_com.salao_id, v_com.id, null, v_id, v_prof.id, v_prof.tipo::text::public.papel_comissao, v_valor_r,
      jsonb_build_object(
        'tipo', 'caixinha', 'valorCentavos', p_valor, 'forma', p_forma, 'quemPagaTaxa', v_quem,
        'resultado', jsonb_build_object('taxaDescontadaCentavos', case when v_quem = 'profissional' then v_taxa_c else 0 end)),
      case when v_dia < privado.hoje_brasilia() then privado.inicio_dia(v_dia) + interval '12 hours' else now() end);
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Porta: remover caixinha lançada errado (dono e recepção, com motivo).
-- Se já foi paga junto com a comissão, é preciso cancelar aquele pagamento antes.
-- ---------------------------------------------------------------------------
create function public.remover_caixinha(p_caixinha_id uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.caixinhas;
begin
  select * into v from public.caixinhas where id = p_caixinha_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o dono podem remover caixinhas.' using errcode = '42501';
  end if;
  if v.removido_em is not null then
    raise exception 'Esta caixinha já foi removida.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  if exists (select 1 from public.comissoes c where c.caixinha_id = v.id and c.pagamento_id is not null) then
    raise exception 'Esta caixinha já foi paga junto com a comissão. Cancele aquele pagamento antes de remover.' using errcode = '22023';
  end if;

  insert into public.comissoes (salao_id, comanda_id, item_id, caixinha_id, profissional_id, papel, valor_centavos, estorno_de, snapshot)
  select c.salao_id, c.comanda_id, null, c.caixinha_id, c.profissional_id, c.papel, -c.valor_centavos, c.id, c.snapshot
  from public.comissoes c
  where c.caixinha_id = v.id and c.estorno_de is null
    and not exists (select 1 from public.comissoes e where e.estorno_de = c.id);

  update public.caixinhas
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = v.id;
end;
$$;

revoke all on function public.registrar_caixinha(uuid, uuid, public.forma_pagamento, bigint, integer, date) from public, anon;
revoke all on function public.remover_caixinha(uuid, text) from public, anon;
grant execute on function public.registrar_caixinha(uuid, uuid, public.forma_pagamento, bigint, integer, date) to authenticated;
grant execute on function public.remover_caixinha(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Juntar comandas: a caixinha vai junto.
-- ---------------------------------------------------------------------------
create or replace function public.juntar_comandas(p_destino uuid, p_origem uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_salao   uuid := privado.comanda_aberta(p_destino);
  v_salao2  uuid := privado.comanda_aberta(p_origem);
  v_dest    public.comandas;
  v_orig    public.comandas;
begin
  if coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o dono podem juntar comandas.' using errcode = '42501';
  end if;
  if p_destino = p_origem then
    raise exception 'Escolha outra comanda para juntar.' using errcode = '22023';
  end if;
  select * into v_dest from public.comandas where id = p_destino for update;
  select * into v_orig from public.comandas where id = p_origem for update;
  if v_salao2 <> v_salao or v_orig.cliente_id <> v_dest.cliente_id then
    raise exception 'Só dá para juntar comandas da mesma cliente.' using errcode = '22023';
  end if;
  if v_dest.desconto_centavos + v_orig.desconto_centavos > 100000000 then
    raise exception 'Desconto alto demais.' using errcode = '22023';
  end if;

  update public.comanda_itens set comanda_id = p_destino where comanda_id = p_origem;
  update public.pagamentos set comanda_id = p_destino where comanda_id = p_origem;
  update public.caixinhas set comanda_id = p_destino where comanda_id = p_origem;
  update public.comissoes set comanda_id = p_destino where comanda_id = p_origem and caixinha_id is not null;
  if v_orig.desconto_centavos > 0 then
    update public.comandas set desconto_centavos = desconto_centavos + v_orig.desconto_centavos where id = p_destino;
  end if;
  update public.comandas
  set situacao = 'cancelada', cancelada_em = now(), motivo_cancelamento = 'Juntada com outra comanda',
      desconto_centavos = 0
  where id = p_origem;
end;
$$;

-- ---------------------------------------------------------------------------
-- Extrato e comprovante de comissões: a caixinha aparece como "Caixinha".
-- ---------------------------------------------------------------------------
create or replace function public.extrato_comissoes(p_salao_id uuid, p_profissional_id uuid, p_de timestamptz, p_ate timestamptz)
returns table(id uuid, criado_em timestamptz, comanda_id uuid, estorno boolean, papel public.papel_comissao, item_nome text, cliente_nome text,
              valor_item_centavos bigint, percentual integer, taxa_centavos bigint, parte_assistente_centavos bigint, valor_centavos bigint,
              pago_em date, total_periodo_centavos bigint, quantidade_periodo bigint)
language plpgsql stable security definer set search_path = ''
as $$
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
    c.criado_em,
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
    and c.criado_em >= p_de and c.criado_em < p_ate
  order by c.criado_em, c.estorno_de nulls first;
end;
$$;

create or replace function public.itens_pagamento_comissao(p_pagamento_id uuid)
returns table(criado_em timestamptz, item_nome text, estorno boolean, valor_centavos bigint)
language sql stable security definer set search_path = ''
as $$
  select c.criado_em,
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
  order by c.criado_em, c.estorno_de nulls first;
$$;

-- ---------------------------------------------------------------------------
-- Caixa do dia: caixinha recebida em dinheiro entra; caixinha repassada pelo caixa sai.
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
  v_cx_dinheiro bigint;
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

  select coalesce(sum(x.valor_centavos) filter (where x.forma = 'dinheiro'), 0),
         coalesce(sum(x.repasse_centavos) filter (where x.repasse = 'caixa'), 0)
  into v_cx_dinheiro, v_cx_pagas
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
    'caixinhas_dinheiro', v_cx_dinheiro,
    'caixinhas_pagas', v_cx_pagas,
    'esperado_dinheiro', coalesce(v_troco, 0) + v_dinheiro + v_reforcos - v_retiradas - v_comissoes - v_vales - v_despesas
                         + v_cx_dinheiro - v_cx_pagas
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Relatório: caixinhas à parte, fora do faturamento. No resultado entram o que foi recebido,
-- a taxa do cartão e o que saiu pelo caixa (a paga junto com a comissão já está em "comissões pagas").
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
      'resultado', v_entradas - v_taxas - v_comissoes - v_vales - v_despesas
                   + v_cx_recebidas - v_cx_taxas - v_cx_pagas_caixa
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
    -- Informativo: comissões (e caixinhas) geradas no período que ainda não foram pagas.
    'comissoes_a_pagar', coalesce((
      select sum(co.valor_centavos) from public.comissoes co
      where co.salao_id = p_salao_id and co.pagamento_id is null and co.criado_em >= v_ini and co.criado_em < v_fim), 0)
  );
end;
$$;
