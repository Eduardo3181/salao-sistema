-- Painel do negócio (pedido da dona, 08/12/2026): evolução e comparação para o dono entender o salão.
-- Decisão da dona: o faturamento conta pela DATA DO ATENDIMENTO (dia em que a comanda foi aberta,
-- horário de Brasília), só comandas fechadas. Faturamento = soma dos itens (como "Vendas" no relatório).
-- "Recebido por forma de pagamento" continua pelo dia em que o dinheiro entrou (data_lancamento).
-- Só o dono.

create function public.painel_negocio(p_salao_id uuid, p_mes date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ini  date := date_trunc('month', p_mes)::date;
  v_fim  date := (date_trunc('month', p_mes) + interval '1 month - 1 day')::date;
  v_ant  date := (date_trunc('month', p_mes) - interval '1 month')::date;
  v_doze date := (date_trunc('month', p_mes) - interval '11 months')::date;
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono vê o painel do negócio.' using errcode = '42501';
  end if;
  if p_mes is null then
    raise exception 'Escolha o mês.' using errcode = '22023';
  end if;

  with atend as (
    -- uma linha por comanda fechada: dia do atendimento e valor
    select c.id, c.cliente_id, (c.aberta_em at time zone 'America/Sao_Paulo')::date as dia,
           (c.aberta_em at time zone 'America/Sao_Paulo') as quando,
           coalesce((select sum(i.total_centavos) from public.comanda_itens i
                     where i.comanda_id = c.id and i.removido_em is null), 0)::bigint as valor
    from public.comandas c
    where c.salao_id = p_salao_id and c.situacao = 'fechada'
  ),
  primeira as (
    select cliente_id, min(dia) as dia from atend group by cliente_id
  ),
  mes_a as (
    select a.*, date_trunc('month', a.dia)::date as mes from atend a where a.dia between v_doze and v_fim
  ),
  resumo as (
    select m.mes,
           sum(m.valor)::bigint as faturamento,
           count(*)::integer as atendimentos,
           count(distinct m.cliente_id)::integer as clientes,
           count(distinct m.cliente_id) filter (where date_trunc('month', p.dia) = m.mes)::integer as novas
    from mes_a m join primeira p on p.cliente_id = m.cliente_id
    group by m.mes
  ),
  agenda as (
    select ag.id, ag.situacao, (min(ai.inicio) at time zone 'America/Sao_Paulo') as inicio
    from public.agendamentos ag
    join public.agendamento_itens ai on ai.agendamento_id = ag.id and ai.salao_id = ag.salao_id
    where ag.salao_id = p_salao_id
    group by ag.id, ag.situacao
  )
  select jsonb_build_object(
    'mes', to_char(v_ini, 'YYYY-MM'),
    'meses', (
      select jsonb_agg(jsonb_build_object(
               'mes', to_char(g.mes, 'YYYY-MM'),
               'faturamento', coalesce(r.faturamento, 0), 'atendimentos', coalesce(r.atendimentos, 0),
               'clientes', coalesce(r.clientes, 0), 'novas', coalesce(r.novas, 0))
             order by g.mes)
      from generate_series(v_doze, v_ini, interval '1 month') g(mes)
      left join resumo r on r.mes = g.mes::date
    ),
    'anterior', (
      select jsonb_build_object('faturamento', coalesce(sum(a.valor), 0)::bigint, 'atendimentos', count(*),
                                'clientes', count(distinct a.cliente_id))
      from atend a where a.dia between v_ant and v_ini - 1
    ),
    'dias_semana', (
      select jsonb_agg(jsonb_build_object('dia', d.dia, 'faturamento', coalesce(x.fat, 0), 'atendimentos', coalesce(x.qtd, 0)) order by d.dia)
      from generate_series(0, 6) d(dia)
      left join (
        select extract(dow from a.dia)::integer as dia, sum(a.valor)::bigint as fat, count(*)::integer as qtd
        from atend a where a.dia between v_ini and v_fim group by 1
      ) x on x.dia = d.dia
    ),
    'horas', coalesce((
      select jsonb_agg(jsonb_build_object('hora', x.hora, 'atendimentos', x.qtd) order by x.hora)
      from (
        select extract(hour from ag.inicio)::integer as hora, count(*)::integer as qtd
        from agenda ag
        where ag.inicio::date between v_ini and v_fim and ag.situacao not in ('cancelado', 'faltou')
        group by 1
      ) x), '[]'::jsonb),
    'agenda', (
      select jsonb_build_object(
               'marcados', count(*),
               'faltas', count(*) filter (where ag.situacao = 'faltou'),
               'cancelados', count(*) filter (where ag.situacao = 'cancelado'))
      from agenda ag where ag.inicio::date between v_ini and v_fim
    ),
    'profissionais', coalesce((
      select jsonb_agg(jsonb_build_object('nome', x.nome, 'faturamento', x.fat, 'atendimentos', x.qtd) order by x.fat desc)
      from (
        select coalesce(pr.nome, 'Sem profissional') as nome, sum(i.total_centavos)::bigint as fat,
               count(distinct a.id)::integer as qtd
        from atend a
        join public.comanda_itens i on i.comanda_id = a.id and i.removido_em is null
        left join public.profissionais pr on pr.id = i.profissional_id and pr.salao_id = p_salao_id
        where a.dia between v_ini and v_fim
        group by 1
      ) x), '[]'::jsonb),
    'servicos', coalesce((
      select jsonb_agg(jsonb_build_object('nome', x.nome, 'tipo', x.tipo, 'quantidade', x.qtd, 'faturamento', x.fat, 'faturamento_anterior', x.fat_ant)
                       order by x.fat desc, x.nome)
      from (
        select i.tipo, coalesce(s.nome, pd.nome, 'Item') as nome,
               coalesce(sum(i.quantidade) filter (where a.dia between v_ini and v_fim), 0)::bigint as qtd,
               coalesce(sum(i.total_centavos) filter (where a.dia between v_ini and v_fim), 0)::bigint as fat,
               coalesce(sum(i.total_centavos) filter (where a.dia between v_ant and v_ini - 1), 0)::bigint as fat_ant
        from atend a
        join public.comanda_itens i on i.comanda_id = a.id and i.removido_em is null
        left join public.servicos s on s.id = i.servico_id
        left join public.produtos pd on pd.id = i.produto_id
        where a.dia between v_ant and v_fim and (i.servico_id is not null or i.produto_id is not null)
        group by i.tipo, coalesce(s.nome, pd.nome, 'Item')
      ) x), '[]'::jsonb),
    'formas', coalesce((
      select jsonb_agg(jsonb_build_object('forma', x.forma, 'total', x.total) order by x.total desc)
      from (
        select p.forma, sum(p.valor_centavos)::bigint as total
        from public.pagamentos p
        where p.salao_id = p_salao_id and p.removido_em is null and p.data_lancamento between v_ini and v_fim
        group by p.forma
      ) x), '[]'::jsonb)
  ) into v;
  return v;
end;
$$;
revoke all on function public.painel_negocio(uuid, date) from public, anon;
grant execute on function public.painel_negocio(uuid, date) to authenticated;
