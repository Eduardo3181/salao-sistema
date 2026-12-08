-- Clientes que sumiram (pedido da dona, 08/12/2026): quem não vem há X dias, para o salão chamar de volta.
-- Decisões da dona:
--  * Dono e recepção veem; profissionais também, se o dono ligar a chave em Configurações
--    (começa desligada). O profissional vê só as clientes que ele já atendeu.
--  * Conta pela data do atendimento (dia em que a comanda foi aberta, horário de Brasília), comandas fechadas.
--  * Quanto a cliente gasta em média aparece só para o dono.
-- Fica de fora quem já tem horário marcado no futuro.

alter table public.configuracao_salao
  add column profissionais_veem_clientes_sumidas boolean not null default false;
grant insert (profissionais_veem_clientes_sumidas) on public.configuracao_salao to authenticated;
grant update (profissionais_veem_clientes_sumidas) on public.configuracao_salao to authenticated;

create function public.clientes_sumidas(p_salao_id uuid, p_dias integer)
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
    resumo as (
      select v.cliente_id, max(v.dia) as ultima, count(*)::integer as qtd,
             (sum(privado.total_comanda(v.comanda_id)) / count(*))::bigint as media
      from visitas v
      group by v.cliente_id
    )
    select c.id, c.nome, c.telefone,
           coalesce((select not a.aceitou from public.consentimentos_whatsapp a
                     where a.salao_id = c.salao_id and a.cliente_id = c.id
                     order by a.registrado_em desc limit 1), false),
           r.ultima, (v_hoje - r.ultima)::integer, r.qtd,
           case when v_perfil = 'dono' then r.media end,
           (select string_agg(distinct p.nome, ', ')
              from visitas v
              join public.comanda_itens it on it.comanda_id = v.comanda_id and it.removido_em is null
              join public.profissionais p on p.id = it.profissional_id and p.salao_id = p_salao_id
             where v.cliente_id = c.id and v.dia = r.ultima)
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
        where v.cliente_id = c.id and it.profissional_id = v_prof))
    order by r.ultima desc, lower(c.nome)
    limit 500;
end;
$$;
revoke all on function public.clientes_sumidas(uuid, integer) from public, anon;
grant execute on function public.clientes_sumidas(uuid, integer) to authenticated;
