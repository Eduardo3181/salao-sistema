-- Retirar só um serviço do horário (pedido da dona, 29/12/2026): a cliente marcou corte e reflexo e
-- desistiu do reflexo. Antes só dava para cancelar o horário inteiro.
-- Quem pode: a mesma regra de excluir o horário (gestor e recepção; profissional, se todos os serviços forem dela).
-- O último serviço não sai por aqui: aí é "Excluir horário", que guarda a situação e o motivo.
-- A retirada fica no registro de atividades (gatilho auditar_agendamento_itens).
create function public.retirar_servico_do_horario(p_item_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agendamento uuid;
  v_situacao    public.situacao_agendamento;
begin
  select i.agendamento_id into v_agendamento from public.agendamento_itens i where i.id = p_item_id;
  if v_agendamento is null or not coalesce(privado.pode_mexer_agendamento(v_agendamento), false) then
    raise exception 'Você não pode alterar este agendamento.' using errcode = '42501';
  end if;

  -- Tranca o agendamento: duas pessoas retirando ao mesmo tempo não podem deixá-lo vazio.
  select a.situacao into v_situacao from public.agendamentos a where a.id = v_agendamento for update;
  if v_situacao in ('cancelado', 'concluido', 'faltou') then
    raise exception 'Este agendamento já foi encerrado e não pode ser alterado.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.agendamento_itens i where i.agendamento_id = v_agendamento and i.id <> p_item_id) then
    raise exception 'Este é o único serviço. Use "Excluir horário".' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.comanda_itens ci
    join public.comandas c on c.id = ci.comanda_id
    where ci.agendamento_item_id = p_item_id and ci.removido_em is null and c.situacao <> 'cancelada'
  ) then
    raise exception 'Este serviço já está na comanda. Retire primeiro da comanda.' using errcode = '22023';
  end if;

  -- Itens já retirados (ou de comanda cancelada) só perdem a ligação com a agenda; o registro deles continua.
  update public.comanda_itens set agendamento_item_id = null where agendamento_item_id = p_item_id;
  delete from public.agendamento_itens where id = p_item_id;
end;
$$;
revoke all on function public.retirar_servico_do_horario(uuid) from public, anon;
grant execute on function public.retirar_servico_do_horario(uuid) to authenticated;
