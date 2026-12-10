-- Comanda puxa todos os serviços da cliente no dia (problema relatado pela dona, 10/12/2026):
-- a cliente tinha cabelo com uma profissional e unha com outra, em horários marcados separados.
-- Ao abrir a comanda pelo horário do cabelo, só o cabelo entrava; a unha só aparecia quando
-- alguém abria pelo outro horário. Agora, ao abrir (ou reabrir a tela) da comanda por um horário,
-- os outros horários da mesma cliente no mesmo dia que ainda não estão em nenhuma comanda entram juntos.
--  * Só quando quem abre é o dono ou a recepção (o profissional continua mexendo só no que é dele).
--  * Só se a comanda está aberta; horários cancelados ou com falta não entram.
--  * Serviço que já esteve numa comanda (mesmo excluído de lá) não volta sozinho.

create or replace function public.abrir_comanda(p_salao_id uuid, p_cliente_id uuid, p_agendamento_id uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_perfil  public.perfil_usuario := privado.perfil_no_salao(p_salao_id);
  v_ag      public.agendamentos;
  v_id      uuid;
  v_dia     date;
  v_ja      boolean := false;
begin
  if v_perfil is null or v_perfil not in ('dono', 'recepcao', 'profissional') then
    raise exception 'Você não pode abrir comandas neste salão.' using errcode = '42501';
  end if;
  if v_perfil = 'profissional' and privado.meu_profissional_id(p_salao_id) is null then
    raise exception 'Sua conta não está ligada a um cadastro em Quem atende.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes c where c.id = p_cliente_id and c.salao_id = p_salao_id and c.ativo) then
    raise exception 'Cliente não encontrada neste salão.' using errcode = '22023';
  end if;

  if p_agendamento_id is not null then
    select * into v_ag from public.agendamentos where id = p_agendamento_id;
    if v_ag.id is null or v_ag.salao_id <> p_salao_id or v_ag.cliente_id <> p_cliente_id then
      raise exception 'Agendamento não encontrado para esta cliente.' using errcode = '22023';
    end if;
    if not coalesce(privado.pode_mexer_agendamento(v_ag.id), false) then
      raise exception 'Este agendamento tem serviço de outra profissional; a comanda fica com a recepção ou o dono.' using errcode = '42501';
    end if;
    if v_ag.situacao in ('cancelado', 'faltou') then
      raise exception 'Agendamento cancelado ou com falta não gera comanda.' using errcode = '22023';
    end if;
    v_dia := privado.dia_do_agendamento(v_ag.id);

    -- O agendamento já está numa comanda (a dele ou uma em que foi juntado)? Usa a mesma.
    select c.id into v_id from public.comandas c
    where c.situacao <> 'cancelada'
      and (c.agendamento_id = v_ag.id
           or exists (select 1 from public.comanda_itens i
                      join public.agendamento_itens ai on ai.id = i.agendamento_item_id
                      where i.comanda_id = c.id and ai.agendamento_id = v_ag.id))
    order by c.aberta_em desc
    limit 1;
    v_ja := v_id is not null;

    -- A cliente já tem comanda aberta do mesmo dia? Os serviços entram nela.
    if v_id is null then
      select c.id into v_id from public.comandas c
      where c.salao_id = p_salao_id and c.cliente_id = p_cliente_id and c.situacao = 'aberta'
        and privado.dia_da_comanda(c.id) = v_dia
      order by c.aberta_em
      limit 1;
    end if;
  end if;

  if v_id is null then
    insert into public.comandas (salao_id, cliente_id, agendamento_id)
    values (p_salao_id, p_cliente_id, p_agendamento_id)
    returning id into v_id;
  end if;

  if p_agendamento_id is not null and not v_ja then
    insert into public.comanda_itens (
      salao_id, comanda_id, tipo, servico_id, profissional_id, agendamento_item_id,
      preco_tabela_centavos, preco_unitario_centavos)
    select p_salao_id, v_id, 'servico', i.servico_id, i.profissional_id, i.id, i.preco_centavos, i.preco_centavos
    from public.agendamento_itens i
    where i.agendamento_id = p_agendamento_id
    order by i.inicio;
  end if;

  -- Outros horários da cliente no mesmo dia que ainda não estão em comanda nenhuma (dono e recepção).
  if p_agendamento_id is not null and v_perfil in ('dono', 'recepcao')
     and exists (select 1 from public.comandas c where c.id = v_id and c.situacao = 'aberta') then
    insert into public.comanda_itens (
      salao_id, comanda_id, tipo, servico_id, profissional_id, agendamento_item_id,
      preco_tabela_centavos, preco_unitario_centavos)
    select p_salao_id, v_id, 'servico', i.servico_id, i.profissional_id, i.id, i.preco_centavos, i.preco_centavos
    from public.agendamento_itens i
    join public.agendamentos a on a.id = i.agendamento_id
    where a.salao_id = p_salao_id and a.cliente_id = p_cliente_id and a.id <> p_agendamento_id
      and a.situacao not in ('cancelado', 'faltou')
      and privado.dia_do_agendamento(a.id) = v_dia
      and not exists (select 1 from public.comandas c2 where c2.agendamento_id = a.id and c2.situacao <> 'cancelada')
      and not exists (select 1 from public.comanda_itens ci
                      join public.agendamento_itens ai on ai.id = ci.agendamento_item_id
                      where ai.agendamento_id = a.id)
    order by i.inicio;
  end if;

  return v_id;
end;
$$;
