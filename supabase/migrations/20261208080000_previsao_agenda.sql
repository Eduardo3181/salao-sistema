-- Previsão da agenda no Painel do negócio (pedido e decisões da dona, 08/12/2026):
-- soma o preço dos serviços já marcados na agenda nos próximos 30 dias (de agora em diante),
-- por dia (horário de Brasília). Não conta horários cancelados, faltas nem já concluídos.
-- É uma previsão: o valor só vira faturamento quando a comanda fecha. Só o dono.

create function public.previsao_agenda(p_salao_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hoje date := privado.hoje_brasilia();
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono vê o painel do negócio.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'hoje', v_hoje,
    'dias', coalesce((
      select jsonb_agg(jsonb_build_object('dia', x.dia, 'valor', x.valor, 'servicos', x.servicos, 'clientes', x.clientes) order by x.dia)
      from (
        select (ai.inicio at time zone 'America/Sao_Paulo')::date as dia,
               sum(ai.preco_centavos)::bigint as valor,
               count(*) as servicos,
               count(distinct ag.cliente_id) as clientes
        from public.agendamento_itens ai
        join public.agendamentos ag on ag.id = ai.agendamento_id and ag.salao_id = ai.salao_id
        where ai.salao_id = p_salao_id
          and ag.situacao in ('agendado', 'confirmado', 'chegou')
          and ai.inicio >= now()
          and (ai.inicio at time zone 'America/Sao_Paulo')::date <= v_hoje + 29
        group by 1
      ) x), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.previsao_agenda(uuid) from public, anon;
grant execute on function public.previsao_agenda(uuid) to authenticated;
