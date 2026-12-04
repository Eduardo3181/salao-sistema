-- Uma comanda por cliente no dia (pedido da dona, 04/12/2026):
--  * a cliente com dois agendamentos no mesmo dia (ex.: cabelo e manicure, marcados separados)
--    paga tudo numa comanda só. Ao abrir a comanda de um agendamento (botão ou "Concluído"),
--    se a cliente já tem comanda ABERTA daquele dia, os serviços entram nela;
--  * comandas que já ficaram separadas podem ser juntadas na tela (só dono e recepção):
--    itens e pagamentos passam para uma, e a outra fica cancelada com o motivo
--    "Juntada com outra comanda". Fica tudo no Registro de atividades.

-- Dia (Brasília) de um agendamento: o do primeiro serviço.
create function privado.dia_do_agendamento(p_agendamento_id uuid)
returns date
language sql stable security definer set search_path = ''
as $$
  select (min(i.inicio) at time zone 'America/Sao_Paulo')::date
  from public.agendamento_itens i where i.agendamento_id = p_agendamento_id;
$$;
revoke all on function privado.dia_do_agendamento(uuid) from public;

-- Dia (Brasília) de uma comanda: o do agendamento de origem, ou o dia em que foi aberta.
create function privado.dia_da_comanda(p_comanda_id uuid)
returns date
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select privado.dia_do_agendamento(c.agendamento_id) where c.agendamento_id is not null),
    (c.aberta_em at time zone 'America/Sao_Paulo')::date)
  from public.comandas c where c.id = p_comanda_id;
$$;
revoke all on function privado.dia_da_comanda(uuid) from public;

-- ---------------------------------------------------------------------------
-- Abrir comanda: agora junta com a comanda aberta da cliente no mesmo dia.
-- ---------------------------------------------------------------------------
create or replace function public.abrir_comanda(p_salao_id uuid, p_cliente_id uuid, p_agendamento_id uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_perfil  public.perfil_usuario := privado.perfil_no_salao(p_salao_id);
  v_ag      public.agendamentos;
  v_id      uuid;
  v_dia     date;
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

    -- O agendamento já está numa comanda (a dele ou uma em que foi juntado)? Devolve a mesma.
    select c.id into v_id from public.comandas c
    where c.situacao <> 'cancelada'
      and (c.agendamento_id = v_ag.id
           or exists (select 1 from public.comanda_itens i
                      join public.agendamento_itens ai on ai.id = i.agendamento_item_id
                      where i.comanda_id = c.id and ai.agendamento_id = v_ag.id))
    order by c.aberta_em desc
    limit 1;
    if v_id is not null then
      return v_id;
    end if;

    -- A cliente já tem comanda aberta do mesmo dia? Os serviços entram nela.
    v_dia := privado.dia_do_agendamento(v_ag.id);
    select c.id into v_id from public.comandas c
    where c.salao_id = p_salao_id and c.cliente_id = p_cliente_id and c.situacao = 'aberta'
      and privado.dia_da_comanda(c.id) = v_dia
    order by c.aberta_em
    limit 1;
  end if;

  if v_id is null then
    insert into public.comandas (salao_id, cliente_id, agendamento_id)
    values (p_salao_id, p_cliente_id, p_agendamento_id)
    returning id into v_id;
  end if;

  if p_agendamento_id is not null then
    insert into public.comanda_itens (
      salao_id, comanda_id, tipo, servico_id, profissional_id, agendamento_item_id,
      preco_tabela_centavos, preco_unitario_centavos)
    select p_salao_id, v_id, 'servico', i.servico_id, i.profissional_id, i.id, i.preco_centavos, i.preco_centavos
    from public.agendamento_itens i
    where i.agendamento_id = p_agendamento_id
    order by i.inicio;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Porta: juntar duas comandas abertas da mesma cliente (só dono e recepção).
-- Itens e pagamentos da "origem" passam para o "destino"; o desconto geral soma;
-- a origem fica cancelada com motivo. Nada é apagado.
-- ---------------------------------------------------------------------------
create function public.juntar_comandas(p_destino uuid, p_origem uuid)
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
  if v_orig.desconto_centavos > 0 then
    update public.comandas set desconto_centavos = desconto_centavos + v_orig.desconto_centavos where id = p_destino;
  end if;
  update public.comandas
  set situacao = 'cancelada', cancelada_em = now(), motivo_cancelamento = 'Juntada com outra comanda',
      desconto_centavos = 0
  where id = p_origem;
end;
$$;
revoke all on function public.juntar_comandas(uuid, uuid) from public, anon;
grant execute on function public.juntar_comandas(uuid, uuid) to authenticated;
