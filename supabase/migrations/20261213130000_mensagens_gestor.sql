-- Pedido da dona (13/12/2026): nas mensagens do sistema, "dono" passa a ser "gestor".
-- Só muda o texto das mensagens; o perfil interno continua "dono". Cada função é a definição atual, com o texto trocado.

-- anotacao_editavel
CREATE OR REPLACE FUNCTION privado.anotacao_editavel(p_anotacao_id uuid)
 RETURNS clientes_anotacoes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.clientes_anotacoes;
  v_perfil text;
begin
  select * into v from public.clientes_anotacoes where id = p_anotacao_id for update;
  v_perfil := case when v.id is not null then privado.perfil_no_salao(v.salao_id) end;
  if v.id is null or not coalesce(v_perfil = 'dono' or (v_perfil = 'profissional' and v.autor_id = auth.uid()), false) then
    raise exception 'Só o gestor ou quem escreveu pode mudar esta anotação.' using errcode = '42501';
  end if;
  return v;
end;
$function$;

-- exigir_dono
CREATE OR REPLACE FUNCTION privado.exigir_dono(p_salao_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor mexe em despesas.' using errcode = '42501';
  end if;
end;
$function$;

-- abrir_caixa
CREATE OR REPLACE FUNCTION public.abrir_caixa(p_salao_id uuid, p_troco bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hoje date := privado.hoje_brasilia();
  v_existente public.caixas;
  v_id uuid;
begin
  if not privado.pode_mexer_caixa(p_salao_id) then
    raise exception 'Só o gestor ou a recepção abrem o caixa.' using errcode = '42501';
  end if;
  if p_troco is null or p_troco < 0 or p_troco > 100000000 then
    raise exception 'Informe o troco inicial (pode ser zero).' using errcode = '22023';
  end if;
  select * into v_existente from public.caixas c where c.salao_id = p_salao_id and c.data = v_hoje;
  if v_existente.id is not null then
    raise exception '%', case when v_existente.situacao = 'aberto' then 'O caixa de hoje já está aberto.'
      else 'O caixa de hoje já foi fechado. Só o gestor pode reabrir.' end using errcode = '22023';
  end if;
  insert into public.caixas (salao_id, data, troco_inicial_centavos) values (p_salao_id, v_hoje, p_troco)
  returning id into v_id;
  return v_id;
end;
$function$;

-- abrir_comanda
CREATE OR REPLACE FUNCTION public.abrir_comanda(p_salao_id uuid, p_cliente_id uuid, p_agendamento_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      raise exception 'Este agendamento tem serviço de outra profissional; a comanda fica com a recepção ou o gestor.' using errcode = '42501';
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
$function$;

-- adicionar_membro
CREATE OR REPLACE FUNCTION public.adicionar_membro(p_salao_id uuid, p_user_id uuid, p_perfil perfil_usuario, p_nome text, p_senha_provisoria boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_nome text := btrim(p_nome);
  v_id   uuid;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor pode adicionar pessoas à equipe.' using errcode = '42501';
  end if;
  if p_perfil = 'dono' then
    raise exception 'Por enquanto não é possível adicionar outro gestor.' using errcode = '22023';
  end if;
  if v_nome is null or char_length(v_nome) not between 2 and 120 then
    raise exception 'O nome deve ter entre 2 e 120 letras.' using errcode = '22023';
  end if;
  if exists (select 1 from public.usuarios_salao where salao_id = p_salao_id and user_id = p_user_id) then
    raise exception 'Esta pessoa já faz parte da equipe.' using errcode = '23505';
  end if;

  insert into public.usuarios_salao (salao_id, user_id, perfil, nome, trocar_senha)
  values (p_salao_id, p_user_id, p_perfil, v_nome, coalesce(p_senha_provisoria, false))
  returning id into v_id;
  return v_id;
end;
$function$;

-- alterar_item_comanda
CREATE OR REPLACE FUNCTION public.alterar_item_comanda(p_item_id uuid, p_quantidade integer, p_preco_unitario bigint, p_desconto bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item    public.comanda_itens;
  v_salao   uuid;
  v_perfil  public.perfil_usuario;
begin
  select * into v_item from public.comanda_itens where id = p_item_id and removido_em is null;
  if v_item.id is null then
    raise exception 'Item não encontrado.' using errcode = '22023';
  end if;
  v_salao := privado.comanda_aberta(v_item.comanda_id);
  v_perfil := privado.perfil_no_salao(v_salao);

  if not coalesce(v_perfil in ('dono', 'recepcao')
          or (v_perfil = 'profissional' and v_item.profissional_id = privado.meu_profissional_id(v_salao)), false) then
    raise exception 'Você não pode alterar este item.' using errcode = '42501';
  end if;
  if (p_preco_unitario <> v_item.preco_unitario_centavos or p_desconto <> v_item.desconto_centavos)
     and not coalesce(privado.pode_alterar_preco(v_salao), false) then
    raise exception 'Você não pode mudar o preço nem dar desconto. Peça à recepção ou ao gestor.' using errcode = '42501';
  end if;
  if v_item.tipo = 'servico' and p_quantidade <> 1 then
    raise exception 'Serviço é lançado um de cada vez.' using errcode = '22023';
  end if;
  if p_desconto < 0 or p_desconto > p_quantidade * p_preco_unitario then
    raise exception 'O desconto não pode ser maior que o valor do item.' using errcode = '22023';
  end if;

  update public.comanda_itens
  set quantidade = p_quantidade, preco_unitario_centavos = p_preco_unitario, desconto_centavos = p_desconto
  where id = p_item_id;
end;
$function$;

-- anotar_cliente
CREATE OR REPLACE FUNCTION public.anotar_cliente(p_cliente_id uuid, p_texto text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cli public.clientes;
  v_id  uuid;
begin
  select * into v_cli from public.clientes where id = p_cliente_id;
  if v_cli.id is null or not privado.pode_anotar(v_cli.salao_id) then
    raise exception 'Só o gestor e os profissionais escrevem anotações.' using errcode = '42501';
  end if;
  if v_cli.removido_em is not null then
    raise exception 'Os dados desta cliente foram apagados a pedido dela.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_texto, ''))) not between 1 and 2000 then
    raise exception 'Escreva a anotação (até 2000 letras).' using errcode = '22023';
  end if;
  insert into public.clientes_anotacoes (salao_id, cliente_id, texto, autor_profissional_id)
  values (v_cli.salao_id, v_cli.id, btrim(p_texto), privado.meu_profissional_id(v_cli.salao_id))
  returning id into v_id;
  return v_id;
end;
$function$;

-- apagar_lembrete_cliente
CREATE OR REPLACE FUNCTION public.apagar_lembrete_cliente(p_lembrete_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.clientes_lembretes := privado.lembrete_visivel(p_lembrete_id);
begin
  if not coalesce(privado.perfil_no_salao(v.salao_id) = 'dono' or v.autor_id = auth.uid(), false) then
    raise exception 'Só o gestor ou quem criou pode apagar este lembrete.' using errcode = '42501';
  end if;
  delete from public.clientes_lembretes where id = v.id;
end;
$function$;

-- cancelar_comanda
CREATE OR REPLACE FUNCTION public.cancelar_comanda(p_comanda_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao uuid := privado.comanda_aberta(p_comanda_id);
begin
  if coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem cancelar comandas.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo do cancelamento (3 a 200 letras).' using errcode = '22023';
  end if;
  if privado.pago_comanda(p_comanda_id) > 0 then
    raise exception 'Esta comanda já tem pagamento. Remova os pagamentos antes de cancelar.' using errcode = '22023';
  end if;
  update public.comandas
  set situacao = 'cancelada', cancelada_em = now(), motivo_cancelamento = btrim(p_motivo)
  where id = p_comanda_id;
end;
$function$;

-- cancelar_movimento_caixa
CREATE OR REPLACE FUNCTION public.cancelar_movimento_caixa(p_movimento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.caixa_movimentos;
begin
  select * into v from public.caixa_movimentos where id = p_movimento_id for update;
  if v.id is null or not privado.pode_mexer_caixa(v.salao_id) then
    raise exception 'Só o gestor ou a recepção mexem no caixa.' using errcode = '42501';
  end if;
  if v.cancelado_em is not null then
    raise exception 'Este movimento já foi cancelado.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.caixas c where c.salao_id = v.salao_id and c.data = v.data and c.situacao = 'aberto') then
    raise exception 'O caixa deste dia está fechado.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo do cancelamento (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.caixa_movimentos
  set cancelado_em = now(), cancelado_por = auth.uid(), motivo_cancelamento = btrim(p_motivo)
  where id = p_movimento_id;
end;
$function$;

-- cancelar_pagamento_comissao
CREATE OR REPLACE FUNCTION public.cancelar_pagamento_comissao(p_pagamento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.pagamentos_comissao;
begin
  select * into v from public.pagamentos_comissao where id = p_pagamento_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor cancela pagamento de comissões.' using errcode = '42501';
  end if;
  if v.cancelado_em is not null then
    raise exception 'Este pagamento já foi cancelado.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo do cancelamento (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.comissoes set pagamento_id = null where pagamento_id = p_pagamento_id;
  update public.pagamentos_comissao
  set cancelado_em = now(), cancelado_por = auth.uid(), motivo_cancelamento = btrim(p_motivo)
  where id = p_pagamento_id;
end;
$function$;

-- cancelar_vale
CREATE OR REPLACE FUNCTION public.cancelar_vale(p_vale_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.vales;
begin
  select * into v from public.vales where id = p_vale_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor cancela vales.' using errcode = '42501';
  end if;
  if v.cancelado_em is not null then
    raise exception 'Este vale já foi cancelado.' using errcode = '22023';
  end if;
  if privado.saldo_vale(v.id) <> v.valor_centavos then
    raise exception 'Este vale já foi descontado em um pagamento. Cancele o pagamento antes.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo do cancelamento (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.vales set cancelado_em = now(), cancelado_por = auth.uid(), motivo_cancelamento = btrim(p_motivo)
  where id = p_vale_id;
end;
$function$;

-- criar_agendamento
CREATE OR REPLACE FUNCTION public.criar_agendamento(p_salao_id uuid, p_cliente_id uuid, p_itens jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perfil   public.perfil_usuario := privado.perfil_no_salao(p_salao_id);
  v_eu       uuid := privado.meu_profissional_id(p_salao_id);
  v_id       uuid;
  v_item     jsonb;
  v_servico  record;
  v_inicio   timestamptz;
  v_duracao  integer;
begin
  if v_perfil is null or v_perfil not in ('dono', 'recepcao', 'profissional') then
    raise exception 'Você não pode marcar horários neste salão.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) not between 1 and 10 then
    raise exception 'Escolha de 1 a 10 serviços.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.clientes c where c.id = p_cliente_id and c.salao_id = p_salao_id and c.ativo) then
    raise exception 'Cliente não encontrada neste salão.' using errcode = '22023';
  end if;

  insert into public.agendamentos (salao_id, cliente_id) values (p_salao_id, p_cliente_id) returning id into v_id;

  for v_item in select * from jsonb_array_elements(p_itens) loop
    -- Duração e preço próprios da profissional, se ela tiver (decisão da dona, 12/12/2026).
    select s.id, coalesce(ps.duracao_min, s.duracao_min) as duracao_min, coalesce(ps.preco_centavos, s.preco_centavos) as preco_centavos
    into v_servico
    from public.servicos s
    left join public.profissional_servicos ps
      on ps.salao_id = s.salao_id and ps.servico_id = s.id and ps.profissional_id = (v_item ->> 'profissional_id')::uuid
    where s.id = (v_item ->> 'servico_id')::uuid and s.salao_id = p_salao_id and s.ativo;
    if v_servico.id is null then
      raise exception 'Serviço não encontrado neste salão.' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.profissionais p
      where p.id = (v_item ->> 'profissional_id')::uuid and p.salao_id = p_salao_id and p.ativo and p.tipo = 'profissional'
    ) then
      raise exception 'Profissional não encontrada neste salão.' using errcode = '22023';
    end if;
    if v_perfil = 'profissional' and (v_item ->> 'profissional_id')::uuid is distinct from v_eu then
      raise exception 'Você só pode marcar horários na sua própria agenda.' using errcode = '42501';
    end if;

    v_inicio := (v_item ->> 'inicio')::timestamptz;
    if v_inicio < now() - interval '5 minutes' and v_perfil = 'profissional' then
      raise exception 'Horário no passado só pode ser marcado pela recepção ou pelo gestor.' using errcode = '42501';
    end if;
    v_duracao := coalesce((v_item ->> 'duracao_min')::integer, v_servico.duracao_min);
    if v_duracao not between 5 and 720 then
      raise exception 'Duração inválida.' using errcode = '22023';
    end if;

    insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
    values (
      p_salao_id, v_id, v_servico.id, (v_item ->> 'profissional_id')::uuid,
      v_inicio, v_inicio + make_interval(mins => v_duracao), v_servico.preco_centavos
    );
  end loop;

  return v_id;
end;
$function$;

-- definir_acesso_membro
CREATE OR REPLACE FUNCTION public.definir_acesso_membro(p_membro_id uuid, p_ativo boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao  uuid;
  v_perfil public.perfil_usuario;
begin
  select salao_id, perfil into v_salao, v_perfil from public.usuarios_salao where id = p_membro_id;

  if v_salao is null or privado.perfil_no_salao(v_salao) is distinct from 'dono' then
    raise exception 'Só o gestor pode mudar o acesso da equipe.' using errcode = '42501';
  end if;
  if v_perfil = 'dono' then
    raise exception 'O acesso do gestor não pode ser tirado por aqui.' using errcode = '22023';
  end if;

  update public.usuarios_salao set ativo = p_ativo where id = p_membro_id;
end;
$function$;

-- definir_ajuda_assistente
CREATE OR REPLACE FUNCTION public.definir_ajuda_assistente(p_assistente_id uuid, p_profissionais uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao uuid;
begin
  select a.salao_id into v_salao
  from public.profissionais a
  where a.id = p_assistente_id and a.tipo = 'assistente';

  if v_salao is null or coalesce(privado.perfil_no_salao(v_salao) = 'dono', false) is not true then
    raise exception 'Só o gestor escolhe quem a assistente ajuda.' using errcode = '42501';
  end if;

  if exists (
    select 1 from unnest(coalesce(p_profissionais, '{}')) as x(id)
    where not exists (
      select 1 from public.profissionais p
      where p.id = x.id and p.salao_id = v_salao and p.tipo = 'profissional')
  ) then
    raise exception 'Escolha apenas profissionais deste salão.' using errcode = '22023';
  end if;

  delete from public.assistentes_profissionais ap
  where ap.salao_id = v_salao and ap.assistente_id = p_assistente_id
    and not (ap.profissional_id = any (coalesce(p_profissionais, '{}')));

  insert into public.assistentes_profissionais (salao_id, assistente_id, profissional_id)
  select distinct v_salao, p_assistente_id, x.id
  from unnest(coalesce(p_profissionais, '{}')) as x(id)
  on conflict do nothing;
end;
$function$;

-- desfazer_importacao_historico
CREATE OR REPLACE FUNCTION public.desfazer_importacao_historico(p_salao_id uuid, p_lote uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_qtd integer;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor pode desfazer a importação.' using errcode = '42501';
  end if;
  delete from public.historico_antigo where salao_id = p_salao_id and lote = p_lote;
  get diagnostics v_qtd = row_count;
  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'desfazer', 'historico_antigo', p_lote, jsonb_build_object('apagadas', v_qtd), null);
  return v_qtd;
end;
$function$;

-- excluir_categoria
CREATE OR REPLACE FUNCTION public.excluir_categoria(p_categoria_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cat public.categorias_servico;
  v_n   integer;
begin
  select c.* into v_cat from public.categorias_servico c where c.id = p_categoria_id for update;
  if v_cat.id is null or privado.perfil_no_salao(v_cat.salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor do salão exclui categorias.' using errcode = '42501';
  end if;
  select count(*) into v_n from public.servicos s where s.salao_id = v_cat.salao_id and s.categoria_id = v_cat.id;
  if v_n > 0 then
    raise exception 'A categoria "%" ainda tem % %. Mude esses serviços de categoria antes de excluir.',
      v_cat.nome, v_n, case when v_n = 1 then 'serviço' else 'serviços' end
      using errcode = '23503';
  end if;

  delete from public.categorias_servico c where c.id = v_cat.id;
  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (v_cat.salao_id, auth.uid(), 'delete', 'categorias_servico', v_cat.id, to_jsonb(v_cat), null);
end;
$function$;

-- exportar_clientes
CREATE OR REPLACE FUNCTION public.exportar_clientes(p_salao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor pode baixar a lista de clientes.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'nome', c.nome, 'telefone', c.telefone, 'nascimento', c.nascimento,
           'observacoes', (select string_agg(a.texto, ' | ' order by a.criado_em)
                           from public.clientes_anotacoes a
                           where a.salao_id = c.salao_id and a.cliente_id = c.id),
           'ativo', c.ativo, 'cadastrado_em', c.criado_em,
           'whatsapp', (select a.aceitou from public.consentimentos_whatsapp a
                        where a.salao_id = c.salao_id and a.cliente_id = c.id
                        order by a.registrado_em desc limit 1),
           'ultima_visita', (select max(cm.fechada_em) from public.comandas cm
                             where cm.salao_id = c.salao_id and cm.cliente_id = c.id and cm.situacao = 'fechada'))
         order by lower(c.nome)), '[]'::jsonb)
    into v
  from public.clientes c
  where c.salao_id = p_salao_id and c.removido_em is null;

  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'exportar', 'clientes', null, null, jsonb_build_object('quantidade', jsonb_array_length(v)));

  return v;
end;
$function$;

-- exportar_dados_cliente
CREATE OR REPLACE FUNCTION public.exportar_dados_cliente(p_salao_id uuid, p_cliente_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor pode baixar os dados de um cliente.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where id = p_cliente_id and salao_id = p_salao_id) then
    raise exception 'Cliente não encontrado.' using errcode = '22023';
  end if;
  if exists (select 1 from public.clientes where id = p_cliente_id and removido_em is not null) then
    raise exception 'Os dados pessoais deste cliente já foram apagados.' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'cliente', (
      select jsonb_build_object(
        'nome', c.nome, 'telefone', c.telefone, 'nascimento', c.nascimento, 'observacoes', c.observacoes,
        'ativo', c.ativo, 'cadastrado_em', c.criado_em)
      from public.clientes c
      where c.id = p_cliente_id and c.salao_id = p_salao_id
    ),
    'aceites', coalesce((
      select jsonb_agg(jsonb_build_object('aceitou', a.aceitou, 'origem', a.origem, 'registrado_em', a.registrado_em)
                       order by a.registrado_em)
      from public.consentimentos_whatsapp a
      where a.salao_id = p_salao_id and a.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'horarios', coalesce((
      select jsonb_agg(jsonb_build_object(
               'inicio', i.inicio, 'servico', s.nome, 'profissional', p.nome,
               'situacao', ag.situacao, 'valor', i.preco_centavos)
             order by i.inicio)
      from public.agendamentos ag
      join public.agendamento_itens i on i.agendamento_id = ag.id and i.salao_id = ag.salao_id
      join public.servicos s on s.id = i.servico_id and s.salao_id = ag.salao_id
      join public.profissionais p on p.id = i.profissional_id and p.salao_id = ag.salao_id
      where ag.salao_id = p_salao_id and ag.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'consumo', coalesce((
      select jsonb_agg(x.linha order by x.quando, x.ordem)
      from (
        select cm.aberta_em as quando, it.criado_em as ordem,
               jsonb_build_object(
                 'data', cm.aberta_em, 'situacao', cm.situacao,
                 'item', coalesce(s.nome, pr.nome), 'profissional', p.nome,
                 'quantidade', it.quantidade, 'total', it.total_centavos) as linha
        from public.comandas cm
        join public.comanda_itens it on it.comanda_id = cm.id and it.salao_id = cm.salao_id and it.removido_em is null
        left join public.servicos s on s.id = it.servico_id and s.salao_id = cm.salao_id
        left join public.produtos pr on pr.id = it.produto_id and pr.salao_id = cm.salao_id
        left join public.profissionais p on p.id = it.profissional_id and p.salao_id = cm.salao_id
        where cm.salao_id = p_salao_id and cm.cliente_id = p_cliente_id
        union all
        select cm.aberta_em, 'infinity'::timestamptz,
               jsonb_build_object(
                 'data', cm.aberta_em, 'situacao', cm.situacao,
                 'item', 'Desconto na comanda', 'profissional', null,
                 'quantidade', 1, 'total', -cm.desconto_centavos)
        from public.comandas cm
        where cm.salao_id = p_salao_id and cm.cliente_id = p_cliente_id and cm.desconto_centavos > 0
      ) x
    ), '[]'::jsonb),
    'pagamentos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'data', pg.criado_em, 'forma', pg.forma, 'parcelas', pg.parcelas, 'valor', pg.valor_centavos)
             order by pg.criado_em)
      from public.pagamentos pg
      join public.comandas cm on cm.id = pg.comanda_id and cm.salao_id = pg.salao_id
      where pg.salao_id = p_salao_id and cm.cliente_id = p_cliente_id and pg.removido_em is null
    ), '[]'::jsonb),
    'anotacoes', coalesce((
      select jsonb_agg(jsonb_build_object('data', a.criado_em, 'texto', a.texto) order by a.criado_em)
      from public.clientes_anotacoes a
      where a.salao_id = p_salao_id and a.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'credito_debito', coalesce((
      select jsonb_agg(jsonb_build_object('data', x.data, 'tipo', x.tipo, 'valor', x.valor_centavos, 'origem', x.descricao) order by x.data)
      from public.clientes_saldo x
      where x.salao_id = p_salao_id and x.cliente_id = p_cliente_id and x.removido_em is null
    ), '[]'::jsonb),
    'historico_sistema_anterior', coalesce((
      select jsonb_agg(jsonb_build_object('data', h.data, 'servico', h.servico, 'profissional', h.profissional, 'valor', h.valor_centavos)
                       order by h.data)
      from public.historico_antigo h
      where h.salao_id = p_salao_id and h.cliente_id = p_cliente_id
    ), '[]'::jsonb),
    'lembretes', coalesce((
      select jsonb_agg(jsonb_build_object('data', l.data, 'nota', l.nota) order by l.data)
      from public.clientes_lembretes l
      where l.salao_id = p_salao_id and l.cliente_id = p_cliente_id
    ), '[]'::jsonb)
  ) into v;

  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'exportar', 'clientes', p_cliente_id, null, null);

  return v;
end;
$function$;

-- fechar_caixa
CREATE OR REPLACE FUNCTION public.fechar_caixa(p_caixa_id uuid, p_contado bigint, p_conferido_pix boolean, p_conferido_cartao boolean, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.caixas;
  v_esperado bigint;
begin
  select * into v from public.caixas where id = p_caixa_id for update;
  if v.id is null or not privado.pode_mexer_caixa(v.salao_id) then
    raise exception 'Só o gestor ou a recepção fecham o caixa.' using errcode = '42501';
  end if;
  if v.situacao <> 'aberto' then
    raise exception 'Este caixa já está fechado.' using errcode = '22023';
  end if;
  if p_contado is null or p_contado < 0 or p_contado > 100000000 then
    raise exception 'Informe quanto dinheiro foi contado.' using errcode = '22023';
  end if;
  v_esperado := (privado.numeros_caixa(v.salao_id, v.data) ->> 'esperado_dinheiro')::bigint;
  if p_contado <> v_esperado and char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'O dinheiro contado é diferente do esperado. Escreva o motivo da diferença (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.caixas
  set situacao = 'fechado', fechado_em = now(), fechado_por = auth.uid(),
      contado_centavos = p_contado, esperado_centavos = v_esperado,
      motivo_diferenca = case when p_contado <> v_esperado then btrim(p_motivo) end,
      conferido_pix = coalesce(p_conferido_pix, false), conferido_cartao = coalesce(p_conferido_cartao, false)
  where id = p_caixa_id;
  return jsonb_build_object('esperado_centavos', v_esperado, 'diferenca_centavos', p_contado - v_esperado);
end;
$function$;

-- importar_clientes
CREATE OR REPLACE FUNCTION public.importar_clientes(p_salao_id uuid, p_linhas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_linha     jsonb;
  v_nome      text;
  v_telefone  text;
  v_inseridas integer := 0;
  v_ja_tinha  integer := 0;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor pode importar clientes.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 2000 then
    raise exception 'Envie no máximo 2000 linhas por vez.' using errcode = '22023';
  end if;

  for v_linha in select * from jsonb_array_elements(p_linhas) loop
    v_nome := btrim(v_linha ->> 'nome');
    v_telefone := nullif(v_linha ->> 'telefone', '');

    -- Já existe? (mesmo telefone; ou, sem telefone, mesmo nome)
    if exists (
      select 1 from public.clientes c
      where c.salao_id = p_salao_id
        and (
          (v_telefone is not null and c.telefone = v_telefone)
          or (v_telefone is null and lower(btrim(c.nome)) = lower(v_nome))
        )
    ) then
      v_ja_tinha := v_ja_tinha + 1;
      continue;
    end if;

    insert into public.clientes (salao_id, nome, telefone, nascimento, observacoes)
    values (
      p_salao_id,
      v_nome,
      v_telefone,
      nullif(v_linha ->> 'nascimento', '')::date,
      nullif(v_linha ->> 'observacoes', '')
    );
    v_inseridas := v_inseridas + 1;
  end loop;

  return jsonb_build_object('inseridas', v_inseridas, 'ja_existiam', v_ja_tinha);
end;
$function$;

-- importar_historico
CREATE OR REPLACE FUNCTION public.importar_historico(p_salao_id uuid, p_linhas jsonb, p_lote uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_linha      jsonb;
  v_nome       text;
  v_tel        text;
  v_cliente    uuid;
  v_data       date;
  v_servico    text;
  v_prof       text;
  v_valor      bigint;
  v_inseridas  integer := 0;
  v_repetidas  integer := 0;
  v_novas      integer := 0;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor pode importar o histórico.' using errcode = '42501';
  end if;
  if p_lote is null then
    raise exception 'Importação sem identificação.' using errcode = '22023';
  end if;
  if exists (select 1 from public.historico_antigo h where h.lote = p_lote and h.salao_id <> p_salao_id) then
    raise exception 'Importação inválida.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) not between 1 and 1000 then
    raise exception 'Envie de 1 a 1000 linhas por vez.' using errcode = '22023';
  end if;

  for v_linha in select * from jsonb_array_elements(p_linhas) loop
    v_nome := btrim(regexp_replace(coalesce(v_linha ->> 'cliente', ''), '\s+', ' ', 'g'));
    v_tel := nullif(v_linha ->> 'telefone', '');
    v_servico := btrim(coalesce(v_linha ->> 'servico', ''));
    v_prof := nullif(btrim(coalesce(v_linha ->> 'profissional', '')), '');
    v_valor := (v_linha ->> 'valor_centavos')::bigint;
    v_data := (v_linha ->> 'data')::date;
    if char_length(v_nome) not between 2 and 120 then
      raise exception 'Nome de cliente inválido.' using errcode = '22023';
    end if;
    if v_tel is not null and v_tel !~ '^[0-9]{10,11}$' then
      raise exception 'Telefone inválido.' using errcode = '22023';
    end if;
    if v_data is null or v_data > privado.hoje_brasilia() then
      raise exception 'Data inválida.' using errcode = '22023';
    end if;

    -- Acha a cliente: telefone; senão (ou se o telefone não estiver cadastrado), o nome.
    v_cliente := null;
    if v_tel is not null then
      select c.id into v_cliente from public.clientes c
      where c.salao_id = p_salao_id and c.removido_em is null and c.telefone = v_tel
      order by c.ativo desc, c.criado_em limit 1;
    end if;
    if v_cliente is null then
      select c.id into v_cliente from public.clientes c
      where c.salao_id = p_salao_id and c.removido_em is null
        and privado.nome_para_busca(c.nome) = privado.nome_para_busca(v_nome)
      order by c.ativo desc, c.criado_em limit 1;
    end if;
    if v_cliente is null then
      insert into public.clientes (salao_id, nome, telefone) values (p_salao_id, v_nome, v_tel) returning id into v_cliente;
      v_novas := v_novas + 1;
    end if;

    -- Já veio numa importação anterior? Pula (importar de novo não duplica).
    if exists (
      select 1 from public.historico_antigo h
      where h.salao_id = p_salao_id and h.cliente_id = v_cliente and h.data = v_data and h.lote <> p_lote
        and h.servico = v_servico and h.profissional is not distinct from v_prof and h.valor_centavos is not distinct from v_valor
    ) then
      v_repetidas := v_repetidas + 1;
      continue;
    end if;

    insert into public.historico_antigo (salao_id, cliente_id, data, servico, profissional, valor_centavos, lote)
    values (p_salao_id, v_cliente, v_data, v_servico, v_prof, v_valor, p_lote);
    v_inseridas := v_inseridas + 1;
  end loop;

  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (p_salao_id, auth.uid(), 'importar', 'historico_antigo', p_lote, null,
          jsonb_build_object('inseridas', v_inseridas, 'repetidas', v_repetidas, 'clientes_novas', v_novas));

  return jsonb_build_object('inseridas', v_inseridas, 'repetidas', v_repetidas, 'clientes_novas', v_novas);
end;
$function$;

-- importar_produtos
CREATE OR REPLACE FUNCTION public.importar_produtos(p_salao_id uuid, p_linhas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_linha     jsonb;
  v_inseridos integer := 0;
  v_ja_tinha  integer := 0;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor pode importar produtos.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 2000 then
    raise exception 'Envie no máximo 2000 linhas por vez.' using errcode = '22023';
  end if;

  for v_linha in select * from jsonb_array_elements(p_linhas) loop
    if exists (
      select 1 from public.produtos p
      where p.salao_id = p_salao_id and lower(btrim(p.nome)) = lower(btrim(v_linha ->> 'nome'))
    ) then
      v_ja_tinha := v_ja_tinha + 1;
      continue;
    end if;

    insert into public.produtos (salao_id, nome, preco_centavos, custo_centavos, categoria, marca)
    values (
      p_salao_id,
      btrim(v_linha ->> 'nome'),
      (v_linha ->> 'preco_centavos')::bigint,
      nullif(v_linha ->> 'custo_centavos', '')::bigint,
      nullif(btrim(coalesce(v_linha ->> 'categoria', '')), ''),
      nullif(btrim(coalesce(v_linha ->> 'marca', '')), '')
    );
    v_inseridos := v_inseridos + 1;
  end loop;

  return jsonb_build_object('inseridos', v_inseridos, 'ja_existiam', v_ja_tinha);
end;
$function$;

-- importar_servicos
CREATE OR REPLACE FUNCTION public.importar_servicos(p_salao_id uuid, p_linhas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_linha      jsonb;
  v_categoria  uuid;
  v_inseridos  integer := 0;
  v_ja_tinha   integer := 0;
  v_categorias integer := 0;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor pode importar serviços.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 2000 then
    raise exception 'Envie no máximo 2000 linhas por vez.' using errcode = '22023';
  end if;

  for v_linha in select * from jsonb_array_elements(p_linhas) loop
    if exists (
      select 1 from public.servicos s
      where s.salao_id = p_salao_id and lower(btrim(s.nome)) = lower(btrim(v_linha ->> 'nome'))
    ) then
      v_ja_tinha := v_ja_tinha + 1;
      continue;
    end if;

    -- Usa a categoria com o mesmo nome; se não existir, cria.
    select id into v_categoria from public.categorias_servico
    where salao_id = p_salao_id and lower(btrim(nome)) = lower(btrim(v_linha ->> 'categoria'));
    if v_categoria is null then
      insert into public.categorias_servico (salao_id, nome)
      values (p_salao_id, btrim(v_linha ->> 'categoria'))
      returning id into v_categoria;
      v_categorias := v_categorias + 1;
    end if;

    insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos)
    values (
      p_salao_id,
      v_categoria,
      btrim(v_linha ->> 'nome'),
      (v_linha ->> 'duracao_min')::integer,
      (v_linha ->> 'preco_centavos')::bigint
    );
    v_inseridos := v_inseridos + 1;
  end loop;

  return jsonb_build_object('inseridos', v_inseridos, 'ja_existiam', v_ja_tinha, 'categorias_criadas', v_categorias);
end;
$function$;

-- juntar_comandas
CREATE OR REPLACE FUNCTION public.juntar_comandas(p_destino uuid, p_origem uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao   uuid := privado.comanda_aberta(p_destino);
  v_salao2  uuid := privado.comanda_aberta(p_origem);
  v_dest    public.comandas;
  v_orig    public.comandas;
begin
  if coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem juntar comandas.' using errcode = '42501';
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
$function$;

-- lancar_item_comanda
CREATE OR REPLACE FUNCTION public.lancar_item_comanda(p_comanda_id uuid, p_tipo tipo_item_comanda, p_ref_id uuid, p_profissional_id uuid DEFAULT NULL::uuid, p_quantidade integer DEFAULT 1, p_preco_unitario bigint DEFAULT NULL::bigint, p_desconto bigint DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao   uuid := privado.comanda_aberta(p_comanda_id);
  v_perfil  public.perfil_usuario := privado.perfil_no_salao(v_salao);
  v_eu      uuid := privado.meu_profissional_id(v_salao);
  v_prof    uuid := p_profissional_id;
  v_tabela  bigint;
  v_id      uuid;
begin
  if v_perfil is null or v_perfil not in ('dono', 'recepcao', 'profissional') then
    raise exception 'Você não pode lançar itens nesta comanda.' using errcode = '42501';
  end if;
  -- A profissional lança sempre em nome dela.
  if v_perfil = 'profissional' then
    if v_prof is not null and v_prof is distinct from v_eu then
      raise exception 'Você só pode lançar itens em seu nome.' using errcode = '42501';
    end if;
    v_prof := v_eu;
  end if;

  if p_tipo = 'servico' then
    -- Preço próprio da profissional, se ela tiver (decisão da dona, 12/12/2026).
    select coalesce(ps.preco_centavos, s.preco_centavos) into v_tabela
    from public.servicos s
    left join public.profissional_servicos ps on ps.salao_id = s.salao_id and ps.servico_id = s.id and ps.profissional_id = v_prof
    where s.id = p_ref_id and s.salao_id = v_salao and s.ativo;
    if v_tabela is null then
      raise exception 'Serviço não encontrado neste salão.' using errcode = '22023';
    end if;
    if p_quantidade <> 1 then
      raise exception 'Serviço é lançado um de cada vez.' using errcode = '22023';
    end if;
    if v_prof is null then
      raise exception 'Escolha a profissional do serviço.' using errcode = '22023';
    end if;
  else
    select p.preco_centavos into v_tabela from public.produtos p where p.id = p_ref_id and p.salao_id = v_salao and p.ativo;
    if v_tabela is null then
      raise exception 'Produto não encontrado neste salão.' using errcode = '22023';
    end if;
  end if;

  if v_prof is not null and not exists (
    select 1 from public.profissionais p
    where p.id = v_prof and p.salao_id = v_salao and p.ativo and p.tipo = 'profissional'
  ) then
    raise exception 'Profissional não encontrada neste salão.' using errcode = '22023';
  end if;

  if (coalesce(p_preco_unitario, v_tabela) <> v_tabela or coalesce(p_desconto, 0) <> 0)
     and not coalesce(privado.pode_alterar_preco(v_salao), false) then
    raise exception 'Você não pode mudar o preço nem dar desconto. Peça à recepção ou ao gestor.' using errcode = '42501';
  end if;
  if coalesce(p_desconto, 0) < 0 or coalesce(p_desconto, 0) > p_quantidade * coalesce(p_preco_unitario, v_tabela) then
    raise exception 'O desconto não pode ser maior que o valor do item.' using errcode = '22023';
  end if;

  insert into public.comanda_itens (
    salao_id, comanda_id, tipo, servico_id, produto_id, profissional_id, quantidade,
    preco_tabela_centavos, preco_unitario_centavos, desconto_centavos)
  values (
    v_salao, p_comanda_id, p_tipo,
    case when p_tipo = 'servico' then p_ref_id end,
    case when p_tipo = 'produto' then p_ref_id end,
    v_prof, p_quantidade, v_tabela, coalesce(p_preco_unitario, v_tabela), coalesce(p_desconto, 0))
  returning id into v_id;
  return v_id;
end;
$function$;

-- lancar_saldo_cliente
CREATE OR REPLACE FUNCTION public.lancar_saldo_cliente(p_cliente_id uuid, p_tipo tipo_saldo_cliente, p_valor bigint, p_descricao text, p_data date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cli public.clientes;
  v_id  uuid;
begin
  select * into v_cli from public.clientes where id = p_cliente_id;
  if v_cli.id is null or coalesce(privado.perfil_no_salao(v_cli.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o gestor ou a recepção lançam crédito e débito.' using errcode = '42501';
  end if;
  if v_cli.removido_em is not null then
    raise exception 'Os dados desta cliente foram apagados a pedido dela.' using errcode = '22023';
  end if;
  if p_tipo is null then
    raise exception 'Escolha crédito ou débito.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 or p_valor > 100000000 then
    raise exception 'Informe o valor.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_descricao, ''))) not between 3 and 200 then
    raise exception 'Escreva de onde vem o valor (3 a 200 letras).' using errcode = '22023';
  end if;
  if p_data is not null and (p_data > privado.hoje_brasilia() or p_data < privado.hoje_brasilia() - 3650) then
    raise exception 'Data inválida.' using errcode = '22023';
  end if;
  insert into public.clientes_saldo (salao_id, cliente_id, tipo, valor_centavos, descricao, data)
  values (v_cli.salao_id, v_cli.id, p_tipo, p_valor, btrim(p_descricao), coalesce(p_data, privado.hoje_brasilia()))
  returning id into v_id;
  return v_id;
end;
$function$;

-- mensagem_do_agendamento
CREATE OR REPLACE FUNCTION public.mensagem_do_agendamento(p_agendamento_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ag     public.agendamentos;
  v_cfg    public.configuracao_online;
  v_token  text;
  v_fim    timestamptz;
  v_ativo  boolean;
begin
  select a.* into v_ag from public.agendamentos a where a.id = p_agendamento_id for update;
  if v_ag.id is null or privado.perfil_no_salao(v_ag.salao_id) is null
     or privado.perfil_no_salao(v_ag.salao_id) not in ('dono', 'recepcao') then
    raise exception 'Só o gestor e a recepção enviam mensagens para a cliente.' using errcode = '42501';
  end if;
  select c.* into v_cfg from public.configuracao_online c where c.salao_id = v_ag.salao_id;
  select max(i.fim) into v_fim from public.agendamento_itens i where i.agendamento_id = v_ag.id;
  v_ativo := v_ag.situacao in ('agendado', 'confirmado') and v_fim > now();

  -- Link pessoal: só para horário que ainda vai acontecer. Usa o código guardado; se não houver, cria.
  if v_ativo then
    select l.token into v_token from public.links_pessoais l where l.agendamento_id = v_ag.id;
    if v_token is null then
      v_token := privado.novo_token_link();
      insert into public.links_pessoais (agendamento_id, salao_id, token) values (v_ag.id, v_ag.salao_id, v_token);
    end if;
    -- Validade acompanha o horário (a equipe pode ter remarcado).
    update public.agendamentos a set
      link_token_hash = privado.hash_texto('link:' || v_token),
      link_valido_ate = v_fim + interval '1 day'
    where a.id = v_ag.id
      and (a.link_token_hash, a.link_valido_ate) is distinct from (privado.hash_texto('link:' || v_token), v_fim + interval '1 day');
  end if;

  return jsonb_build_object(
    'salao', (select s.nome from public.saloes s where s.id = v_ag.salao_id),
    'cliente', (select cl.nome from public.clientes cl where cl.salao_id = v_ag.salao_id and cl.id = v_ag.cliente_id),
    'telefone', (select cl.telefone from public.clientes cl where cl.salao_id = v_ag.salao_id and cl.id = v_ag.cliente_id),
    'situacao', v_ag.situacao,
    'pendente', v_ag.pedido_pendente,
    'cancelamento_min_h', coalesce(v_cfg.cancelamento_min_h, 24),
    'token', v_token,
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object('servico', s.nome, 'profissional', p.nome, 'inicio', i.inicio, 'fim', i.fim) order by i.inicio)
      from public.agendamento_itens i
      join public.servicos s on s.salao_id = i.salao_id and s.id = i.servico_id
      join public.profissionais p on p.salao_id = i.salao_id and p.id = i.profissional_id
      where i.agendamento_id = v_ag.id
    ), '[]'::jsonb)
  );
end;
$function$;

-- mover_profissional
CREATE OR REPLACE FUNCTION public.mover_profissional(p_profissional_id uuid, p_para_cima boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_eu      public.profissionais%rowtype;
  v_vizinho public.profissionais%rowtype;
begin
  select * into v_eu from public.profissionais where id = p_profissional_id for update;
  if not found or coalesce(privado.perfil_no_salao(v_eu.salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor pode mudar a ordem de quem atende.' using errcode = '42501';
  end if;

  select * into v_vizinho
    from public.profissionais p
   where p.salao_id = v_eu.salao_id
     and p.tipo = v_eu.tipo
     and p.ativo
     and p.id <> v_eu.id
     and case when p_para_cima then (p.ordem, lower(p.nome)) < (v_eu.ordem, lower(v_eu.nome))
              else (p.ordem, lower(p.nome)) > (v_eu.ordem, lower(v_eu.nome)) end
   order by case when p_para_cima then p.ordem end desc,
            case when p_para_cima then lower(p.nome) end desc,
            case when not p_para_cima then p.ordem end asc,
            case when not p_para_cima then lower(p.nome) end asc
   limit 1
   for update;
  if not found then
    return; -- já está no começo (ou no fim) da lista
  end if;

  -- Se houver posições repetidas no salão (raro: dois cadastros ao mesmo tempo), renumera tudo antes de trocar.
  if exists (select 1 from public.profissionais where salao_id = v_eu.salao_id group by ordem having count(*) > 1) then
    update public.profissionais p
       set ordem = x.n
      from (select id, row_number() over (order by ordem, lower(nome), id) as n
              from public.profissionais where salao_id = v_eu.salao_id) x
     where p.id = x.id;
    select ordem into v_eu.ordem from public.profissionais where id = v_eu.id;
    select ordem into v_vizinho.ordem from public.profissionais where id = v_vizinho.id;
  end if;

  -- Troca de lugar com o vizinho.
  update public.profissionais set ordem = v_vizinho.ordem where id = v_eu.id;
  update public.profissionais set ordem = v_eu.ordem where id = v_vizinho.id;
end;
$function$;

-- painel_negocio
CREATE OR REPLACE FUNCTION public.painel_negocio(p_salao_id uuid, p_mes date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ini  date := date_trunc('month', p_mes)::date;
  v_fim  date := (date_trunc('month', p_mes) + interval '1 month - 1 day')::date;
  v_ant  date := (date_trunc('month', p_mes) - interval '1 month')::date;
  v_doze date := (date_trunc('month', p_mes) - interval '11 months')::date;
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor vê o painel do negócio.' using errcode = '42501';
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
$function$;

-- previsao_agenda
CREATE OR REPLACE FUNCTION public.previsao_agenda(p_salao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hoje date := privado.hoje_brasilia();
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor vê o painel do negócio.' using errcode = '42501';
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
$function$;

-- reabrir_caixa
CREATE OR REPLACE FUNCTION public.reabrir_caixa(p_caixa_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.caixas;
begin
  select * into v from public.caixas where id = p_caixa_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor reabre o caixa.' using errcode = '42501';
  end if;
  if v.situacao <> 'fechado' then
    raise exception 'Este caixa não está fechado.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo da reabertura (3 a 200 letras).' using errcode = '22023';
  end if;
  -- O fechamento anterior fica no histórico de atividades (auditoria guarda o antes e o depois).
  update public.caixas
  set situacao = 'aberto', fechado_em = null, fechado_por = null, contado_centavos = null, esperado_centavos = null,
      motivo_diferenca = null, conferido_pix = false, conferido_cartao = false,
      reaberto_em = now(), motivo_reabertura = btrim(p_motivo)
  where id = p_caixa_id;
end;
$function$;

-- reabrir_comanda
CREATE OR REPLACE FUNCTION public.reabrir_comanda(p_comanda_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.comandas;
begin
  select * into v from public.comandas where id = p_comanda_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem reabrir comandas.' using errcode = '42501';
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
$function$;

-- receber_divida_cliente
CREATE OR REPLACE FUNCTION public.receber_divida_cliente(p_cliente_id uuid, p_forma forma_pagamento, p_valor bigint, p_parcelas integer DEFAULT 1, p_recebido bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    raise exception 'Só o gestor ou a recepção recebem dívidas.' using errcode = '42501';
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
$function$;

-- registrar_movimento_caixa
CREATE OR REPLACE FUNCTION public.registrar_movimento_caixa(p_salao_id uuid, p_tipo tipo_movimento_caixa, p_valor bigint, p_motivo text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hoje date := privado.hoje_brasilia();
  v_id uuid;
begin
  if not privado.pode_mexer_caixa(p_salao_id) then
    raise exception 'Só o gestor ou a recepção mexem no caixa.' using errcode = '42501';
  end if;
  perform 1 from public.caixas c where c.salao_id = p_salao_id and c.data = v_hoje and c.situacao = 'aberto' for update;
  if not found then
    raise exception 'Abra o caixa de hoje antes.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 or p_valor > 100000000 then
    raise exception 'Informe o valor.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  if p_tipo = 'retirada' and p_valor > (privado.numeros_caixa(p_salao_id, v_hoje) ->> 'esperado_dinheiro')::bigint then
    raise exception 'Não há esse valor em dinheiro no caixa.' using errcode = '22023';
  end if;
  insert into public.caixa_movimentos (salao_id, data, tipo, valor_centavos, motivo)
  values (p_salao_id, v_hoje, p_tipo, p_valor, btrim(p_motivo))
  returning id into v_id;
  return v_id;
end;
$function$;

-- registrar_pagamento_comissao
CREATE OR REPLACE FUNCTION public.registrar_pagamento_comissao(p_salao_id uuid, p_profissional_id uuid, p_ate date, p_valor_conferido bigint, p_meio meio_pagamento_comissao, p_pago_em date, p_observacao text DEFAULT NULL::text, p_desconto_vales bigint DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids    uuid[];
  v_total  bigint;
  v_menor  timestamptz;
  v_id     uuid;
  v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;
  v_vales  bigint;
  v_resta  bigint;
  v_vale   record;
  v_parte  bigint;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor registra pagamento de comissões.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profissionais p where p.id = p_profissional_id and p.salao_id = p_salao_id) then
    raise exception 'Pessoa não encontrada.' using errcode = '22023';
  end if;
  if p_ate is null or p_ate > v_hoje then
    raise exception 'A data final não pode ser depois de hoje.' using errcode = '22023';
  end if;
  if p_pago_em is null or p_pago_em > v_hoje or p_pago_em < v_hoje - 366 then
    raise exception 'Data do pagamento inválida.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_observacao, '')) > 200 then
    raise exception 'Observação com mais de 200 letras.' using errcode = '22023';
  end if;
  if p_desconto_vales is null or p_desconto_vales < 0 then
    raise exception 'Desconto de vale inválido.' using errcode = '22023';
  end if;

  -- Trava os lançamentos a pagar e os vales desta pessoa (dois pagamentos ao mesmo tempo não usam os mesmos).
  perform 1 from public.comissoes c
  where c.salao_id = p_salao_id and c.profissional_id = p_profissional_id and c.pagamento_id is null
  for update;
  perform 1 from public.vales v
  where v.salao_id = p_salao_id and v.profissional_id = p_profissional_id and v.cancelado_em is null
  for update;

  select array_agg(c.id order by c.criado_em), coalesce(sum(c.valor_centavos), 0), min(c.criado_em)
  into v_ids, v_total, v_menor
  from public.comissoes c
  where c.salao_id = p_salao_id
    and c.profissional_id = p_profissional_id
    and c.pagamento_id is null
    and c.criado_em < ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo');

  if v_total <> coalesce(p_valor_conferido, -1) then
    raise exception 'Os valores mudaram desde que a tela foi aberta. Confira de novo antes de pagar.' using errcode = '22023';
  end if;
  if p_pago_em < (select max((c.criado_em at time zone 'America/Sao_Paulo')::date) from public.comissoes c where c.id = any (v_ids)) then
    raise exception 'A data do pagamento não pode ser antes das comissões que ele quita.' using errcode = '22023';
  end if;
  if v_total <= 0 then
    raise exception 'Não há valor a pagar para esta pessoa no período.' using errcode = '22023';
  end if;

  -- Vales: nunca descontar mais do que está em aberto, nem mais do que o valor a pagar.
  select coalesce(sum(privado.saldo_vale(v.id)), 0) into v_vales
  from public.vales v
  where v.salao_id = p_salao_id and v.profissional_id = p_profissional_id and v.cancelado_em is null;
  if p_desconto_vales > v_vales then
    raise exception 'O desconto é maior que os vales em aberto desta pessoa.' using errcode = '22023';
  end if;
  if p_desconto_vales > v_total then
    raise exception 'O desconto de vale não pode passar do valor a pagar.' using errcode = '22023';
  end if;

  insert into public.pagamentos_comissao (
    salao_id, profissional_id, ate, primeiro_lancamento, valor_centavos, quantidade, lancamentos, meio, pago_em, observacao,
    desconto_vales_centavos)
  values (
    p_salao_id, p_profissional_id, p_ate, (v_menor at time zone 'America/Sao_Paulo')::date, v_total,
    cardinality(v_ids), v_ids, p_meio, p_pago_em, nullif(btrim(coalesce(p_observacao, '')), ''),
    p_desconto_vales)
  returning id into v_id;

  update public.comissoes set pagamento_id = v_id where id = any (v_ids);

  -- Distribui o desconto pelos vales, do mais antigo para o mais novo.
  v_resta := p_desconto_vales;
  for v_vale in
    select v.id, privado.saldo_vale(v.id) as saldo from public.vales v
    where v.salao_id = p_salao_id and v.profissional_id = p_profissional_id and v.cancelado_em is null
    order by v.dado_em, v.criado_em
  loop
    exit when v_resta <= 0;
    continue when v_vale.saldo <= 0;
    v_parte := least(v_vale.saldo, v_resta);
    insert into public.vale_descontos (salao_id, vale_id, pagamento_id, valor_centavos)
    values (p_salao_id, v_vale.id, v_id, v_parte);
    v_resta := v_resta - v_parte;
  end loop;
  return v_id;
end;
$function$;

-- registrar_vale
CREATE OR REPLACE FUNCTION public.registrar_vale(p_salao_id uuid, p_profissional_id uuid, p_valor bigint, p_dado_em date, p_meio meio_pagamento_comissao, p_observacao text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id   uuid;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor registra vales.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profissionais p where p.id = p_profissional_id and p.salao_id = p_salao_id) then
    raise exception 'Pessoa não encontrada.' using errcode = '22023';
  end if;
  if p_valor is null or p_valor < 1 or p_valor > 100000000 then
    raise exception 'Informe o valor do vale.' using errcode = '22023';
  end if;
  if p_dado_em is null or p_dado_em > v_hoje or p_dado_em < v_hoje - 366 then
    raise exception 'Data do vale inválida.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_observacao, '')) > 200 then
    raise exception 'Observação com mais de 200 letras.' using errcode = '22023';
  end if;
  insert into public.vales (salao_id, profissional_id, valor_centavos, dado_em, meio, observacao)
  values (p_salao_id, p_profissional_id, p_valor, p_dado_em, p_meio, nullif(btrim(coalesce(p_observacao, '')), ''))
  returning id into v_id;
  return v_id;
end;
$function$;

-- relatorio_periodo
CREATE OR REPLACE FUNCTION public.relatorio_periodo(p_salao_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    raise exception 'Só o gestor vê os relatórios.' using errcode = '42501';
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
$function$;

-- remarcar_item
CREATE OR REPLACE FUNCTION public.remarcar_item(p_item_id uuid, p_inicio timestamp with time zone, p_profissional_id uuid DEFAULT NULL::uuid, p_duracao_min integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item     public.agendamento_itens;
  v_perfil   public.perfil_usuario;
  v_situacao public.situacao_agendamento;
  v_prof     uuid;
  v_duracao  integer;
  v_pode     boolean;
begin
  select * into v_item from public.agendamento_itens where id = p_item_id;
  if v_item.id is null then
    raise exception 'Horário não encontrado.' using errcode = '22023';
  end if;
  v_perfil := privado.perfil_no_salao(v_item.salao_id);
  v_prof := coalesce(p_profissional_id, v_item.profissional_id);

  v_pode := coalesce(
    v_perfil in ('dono', 'recepcao')
    or (v_perfil = 'profissional'
        and v_item.profissional_id = privado.meu_profissional_id(v_item.salao_id)
        and v_prof = v_item.profissional_id),
    false);
  if not v_pode then
    raise exception 'Você não pode remarcar este horário.' using errcode = '42501';
  end if;

  select situacao into v_situacao from public.agendamentos where id = v_item.agendamento_id;
  if v_situacao in ('cancelado', 'concluido', 'faltou') then
    raise exception 'Este agendamento já foi encerrado e não pode ser remarcado.' using errcode = '22023';
  end if;
  if p_inicio < now() - interval '5 minutes' and v_perfil = 'profissional' then
    raise exception 'Horário no passado só pode ser marcado pela recepção ou pelo gestor.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profissionais p
    where p.id = v_prof and p.salao_id = v_item.salao_id and p.ativo and p.tipo = 'profissional'
  ) then
    raise exception 'Profissional não encontrada neste salão.' using errcode = '22023';
  end if;

  v_duracao := coalesce(p_duracao_min, (extract(epoch from v_item.fim - v_item.inicio) / 60)::integer);
  if v_duracao not between 5 and 720 then
    raise exception 'Duração inválida.' using errcode = '22023';
  end if;

  update public.agendamento_itens
  set inicio = p_inicio, fim = p_inicio + make_interval(mins => v_duracao), profissional_id = v_prof
  where id = p_item_id;
end;
$function$;

-- remover_caixinha
CREATE OR REPLACE FUNCTION public.remover_caixinha(p_caixinha_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.caixinhas;
begin
  select * into v from public.caixinhas where id = p_caixinha_id;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem remover caixinhas.' using errcode = '42501';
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
$function$;

-- remover_dados_cliente
CREATE OR REPLACE FUNCTION public.remover_dados_cliente(p_salao_id uuid, p_cliente_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor pode apagar os dados de um cliente.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where id = p_cliente_id and salao_id = p_salao_id) then
    raise exception 'Cliente não encontrado.' using errcode = '22023';
  end if;
  if exists (select 1 from public.clientes where id = p_cliente_id and removido_em is not null) then
    raise exception 'Os dados deste cliente já foram apagados.' using errcode = '22023';
  end if;

  delete from public.clientes_anotacoes where salao_id = p_salao_id and cliente_id = p_cliente_id;
  delete from public.clientes_lembretes where salao_id = p_salao_id and cliente_id = p_cliente_id;
  delete from public.historico_antigo where salao_id = p_salao_id and cliente_id = p_cliente_id;
  update public.clientes_saldo set descricao = 'Dados apagados a pedido da cliente'
  where salao_id = p_salao_id and cliente_id = p_cliente_id;

  update public.clientes
     set nome = 'Cliente removido',
         telefone = null,
         nascimento = null,
         observacoes = null,
         ativo = false,
         removido_em = now(),
         atualizado_em = now()
   where id = p_cliente_id and salao_id = p_salao_id;
end;
$function$;

-- remover_item_comanda
CREATE OR REPLACE FUNCTION public.remover_item_comanda(p_item_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item   public.comanda_itens;
  v_salao  uuid;
begin
  select * into v_item from public.comanda_itens where id = p_item_id and removido_em is null;
  if v_item.id is null then
    raise exception 'Item não encontrado.' using errcode = '22023';
  end if;
  v_salao := privado.comanda_aberta(v_item.comanda_id);
  if coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem excluir itens da comanda.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo da exclusão (3 a 200 letras).' using errcode = '22023';
  end if;

  update public.comanda_itens
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = p_item_id;
end;
$function$;

-- remover_membro
CREATE OR REPLACE FUNCTION public.remover_membro(p_membro_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao  uuid;
  v_user   uuid;
  v_perfil public.perfil_usuario;
  v_ativo  boolean;
begin
  select salao_id, user_id, perfil, ativo into v_salao, v_user, v_perfil, v_ativo
    from public.usuarios_salao where id = p_membro_id;

  if v_salao is null or coalesce(privado.perfil_no_salao(v_salao) = 'dono', false) is not true then
    raise exception 'Só o gestor pode apagar o acesso de alguém da equipe.' using errcode = '42501';
  end if;
  if v_perfil = 'dono' or v_user = (select auth.uid()) then
    raise exception 'O acesso do gestor não pode ser apagado por aqui.' using errcode = '22023';
  end if;
  if v_ativo then
    raise exception 'Primeiro tire o acesso da pessoa; depois é possível apagar.' using errcode = '22023';
  end if;

  -- O cadastro de quem atende fica (o nome segue nas comissões), só deixa de estar ligado ao login.
  update public.profissionais set user_id = null where salao_id = v_salao and user_id = v_user;
  delete from public.usuarios_salao where id = p_membro_id;

  return jsonb_build_object(
    'user_id', v_user,
    'em_outro_salao', exists (select 1 from public.usuarios_salao where user_id = v_user)
  );
end;
$function$;

-- remover_pagamento
CREATE OR REPLACE FUNCTION public.remover_pagamento(p_pagamento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pag    public.pagamentos;
  v_salao  uuid;
begin
  select * into v_pag from public.pagamentos where id = p_pagamento_id and removido_em is null;
  if v_pag.id is null then
    raise exception 'Pagamento não encontrado.' using errcode = '22023';
  end if;
  v_salao := privado.comanda_aberta(v_pag.comanda_id);
  if coalesce(privado.perfil_no_salao(v_salao) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só a recepção ou o gestor podem remover pagamentos.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.pagamentos
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = p_pagamento_id;
end;
$function$;

-- remover_recebimento_divida
CREATE OR REPLACE FUNCTION public.remover_recebimento_divida(p_pagamento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.pagamentos;
begin
  select * into v from public.pagamentos where id = p_pagamento_id for update;
  if v.id is null or v.quita_divida_de is null
     or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o gestor ou a recepção desfazem recebimentos de dívida.' using errcode = '42501';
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
$function$;

-- remover_saldo_cliente
CREATE OR REPLACE FUNCTION public.remover_saldo_cliente(p_lancamento_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.clientes_saldo;
begin
  select * into v from public.clientes_saldo where id = p_lancamento_id for update;
  if v.id is null or coalesce(privado.perfil_no_salao(v.salao_id) in ('dono', 'recepcao'), false) is not true then
    raise exception 'Só o gestor ou a recepção removem lançamentos.' using errcode = '42501';
  end if;
  if v.removido_em is not null then
    raise exception 'Este lançamento já foi removido.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_motivo, ''))) not between 3 and 200 then
    raise exception 'Escreva o motivo (3 a 200 letras).' using errcode = '22023';
  end if;
  update public.clientes_saldo
  set removido_em = now(), removido_por = auth.uid(), motivo_remocao = btrim(p_motivo)
  where id = v.id;
end;
$function$;

-- saldos_comissao_a_pagar
CREATE OR REPLACE FUNCTION public.saldos_comissao_a_pagar(p_salao_id uuid, p_ate date)
 RETURNS TABLE(profissional_id uuid, total_centavos bigint, quantidade bigint, mais_antigo timestamp with time zone, vales_centavos bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o gestor vê os valores a pagar.' using errcode = '42501';
  end if;
  return query
  select c.profissional_id, sum(c.valor_centavos)::bigint, count(*), min(c.criado_em),
    coalesce((select sum(privado.saldo_vale(v.id)) from public.vales v
              where v.salao_id = p_salao_id and v.profissional_id = c.profissional_id and v.cancelado_em is null), 0)::bigint
  from public.comissoes c
  where c.salao_id = p_salao_id
    and c.pagamento_id is null
    and c.criado_em < ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
  group by c.profissional_id;
end;
$function$;

-- salvar_configuracao_online
CREATE OR REPLACE FUNCTION public.salvar_configuracao_online(p_salao_id uuid, p_config jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_atual public.configuracao_online;
  v_novo  public.configuracao_online;
  v_slug text := lower(trim(coalesce(p_config ->> 'slug', '')));
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o gestor do salão altera o link de agendamento.' using errcode = '42501';
  end if;
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(v_slug) not between 3 and 60 then
    raise exception 'Endereço inválido. Use de 3 a 60 letras minúsculas, números e hífen (ex.: salao-da-maria).' using errcode = '22023';
  end if;

  -- Fila por endereço: dois salões pedindo o mesmo endereço ao mesmo tempo não passam juntos.
  perform pg_advisory_xact_lock(hashtextextended('slug-link:' || v_slug, 0));

  if exists (select 1 from public.configuracao_online c where c.slug = v_slug and c.salao_id <> p_salao_id)
     or exists (select 1 from public.configuracao_online_slugs_antigos a
                where a.slug = v_slug and a.salao_id <> p_salao_id and a.valido_ate > now()) then
    raise exception 'Este endereço já está em uso por outro salão. Escolha outro.' using errcode = '23505';
  end if;

  select * into v_atual from public.configuracao_online c where c.salao_id = p_salao_id for update;

  -- Endereço antigo reservado e expirado de outro salão: libera.
  delete from public.configuracao_online_slugs_antigos a where a.slug = v_slug and a.valido_ate <= now();
  -- O salão voltou a um endereço que já foi dele: deixa de ser "antigo".
  delete from public.configuracao_online_slugs_antigos a where a.slug = v_slug and a.salao_id = p_salao_id;

  if v_atual.salao_id is null then
    insert into public.configuracao_online (salao_id, slug) values (p_salao_id, v_slug);
  elsif v_atual.slug <> v_slug then
    insert into public.configuracao_online_slugs_antigos (slug, salao_id, valido_ate)
    values (v_atual.slug, p_salao_id, now() + interval '90 days')
    on conflict (slug) do update set salao_id = excluded.salao_id, valido_ate = excluded.valido_ate;
  end if;

  -- Valores novos: o que não veio no pedido continua como está.
  select * into v_novo from public.configuracao_online c where c.salao_id = p_salao_id;
  v_novo.slug               := v_slug;
  v_novo.ativo              := coalesce((p_config ->> 'ativo')::boolean, v_novo.ativo);
  v_novo.passo_grade_min    := coalesce((p_config ->> 'passo_grade_min')::integer, v_novo.passo_grade_min);
  v_novo.mostrar_preco      := coalesce((p_config ->> 'mostrar_preco')::boolean, v_novo.mostrar_preco);
  v_novo.agrupar_categoria  := coalesce((p_config ->> 'agrupar_categoria')::boolean, v_novo.agrupar_categoria);
  v_novo.antecedencia_min_h := coalesce((p_config ->> 'antecedencia_min_h')::integer, v_novo.antecedencia_min_h);
  v_novo.janela_max_dias    := coalesce((p_config ->> 'janela_max_dias')::integer, v_novo.janela_max_dias);
  v_novo.cancelamento_min_h := coalesce((p_config ->> 'cancelamento_min_h')::integer, v_novo.cancelamento_min_h);
  v_novo.pedido_entra       := coalesce(p_config ->> 'pedido_entra', v_novo.pedido_entra);
  -- Logomarca: só aceita arquivo dentro da pasta do próprio salão. "" apaga.
  if p_config ? 'logo_path' then
    if coalesce(p_config ->> 'logo_path', '') = '' then
      v_novo.logo_path := null;
    elsif (p_config ->> 'logo_path') ~ ('^' || p_salao_id::text || '/[A-Za-z0-9._-]+$') and (p_config ->> 'logo_path') !~ '\.\.' then
      v_novo.logo_path := p_config ->> 'logo_path';
    else
      raise exception 'Arquivo da logomarca inválido.' using errcode = '22023';
    end if;
  end if;

  -- Só grava (e só vai para o registro de atividades) se algo mudou.
  update public.configuracao_online c set
    slug = v_novo.slug, ativo = v_novo.ativo, passo_grade_min = v_novo.passo_grade_min,
    mostrar_preco = v_novo.mostrar_preco, agrupar_categoria = v_novo.agrupar_categoria,
    antecedencia_min_h = v_novo.antecedencia_min_h, janela_max_dias = v_novo.janela_max_dias,
    cancelamento_min_h = v_novo.cancelamento_min_h, logo_path = v_novo.logo_path, pedido_entra = v_novo.pedido_entra,
    atualizado_em = now()
  where c.salao_id = p_salao_id
    and (c.slug, c.ativo, c.passo_grade_min, c.mostrar_preco, c.agrupar_categoria, c.antecedencia_min_h,
         c.janela_max_dias, c.cancelamento_min_h, c.logo_path, c.pedido_entra)
        is distinct from
        (v_novo.slug, v_novo.ativo, v_novo.passo_grade_min, v_novo.mostrar_preco, v_novo.agrupar_categoria,
         v_novo.antecedencia_min_h, v_novo.janela_max_dias, v_novo.cancelamento_min_h, v_novo.logo_path, v_novo.pedido_entra);
exception
  when check_violation then
    raise exception 'Algum valor está fora do permitido. Confira e tente de novo.' using errcode = '22023';
  when invalid_text_representation then
    raise exception 'Algum valor está em formato inválido. Confira e tente de novo.' using errcode = '22023';
end;
$function$;

-- salvar_servicos_profissional
CREATE OR REPLACE FUNCTION public.salvar_servicos_profissional(p_profissional_id uuid, p_itens jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_salao uuid;
  v_antes jsonb;
  v_depois jsonb;
  v_item jsonb;
  v_dur integer;
  v_preco bigint;
begin
  select p.salao_id into v_salao from public.profissionais p where p.id = p_profissional_id and p.tipo = 'profissional';
  if v_salao is null or coalesce(privado.perfil_no_salao(v_salao) = 'dono', false) is not true then
    raise exception 'Só o gestor escolhe os serviços de cada profissional.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) > 500 then
    raise exception 'Lista de serviços inválida.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_itens) x
    where not exists (select 1 from public.servicos s where s.id = (x ->> 'servico_id')::uuid and s.salao_id = v_salao)
  ) then
    raise exception 'Escolha apenas serviços deste salão.' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('servico_id', servico_id, 'duracao_min', duracao_min, 'preco_centavos', preco_centavos) order by servico_id), '[]')
  into v_antes from public.profissional_servicos where salao_id = v_salao and profissional_id = p_profissional_id;

  delete from public.profissional_servicos ps
  where ps.salao_id = v_salao and ps.profissional_id = p_profissional_id
    and not exists (select 1 from jsonb_array_elements(p_itens) x where (x ->> 'servico_id')::uuid = ps.servico_id);

  for v_item in select * from jsonb_array_elements(p_itens) loop
    v_dur := nullif(v_item ->> 'duracao_min', '')::integer;
    v_preco := nullif(v_item ->> 'preco_centavos', '')::bigint;
    insert into public.profissional_servicos (salao_id, profissional_id, servico_id, duracao_min, preco_centavos)
    values (v_salao, p_profissional_id, (v_item ->> 'servico_id')::uuid, v_dur, v_preco)
    on conflict (salao_id, profissional_id, servico_id)
    do update set duracao_min = excluded.duracao_min, preco_centavos = excluded.preco_centavos;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('servico_id', servico_id, 'duracao_min', duracao_min, 'preco_centavos', preco_centavos) order by servico_id), '[]')
  into v_depois from public.profissional_servicos where salao_id = v_salao and profissional_id = p_profissional_id;

  if v_antes is distinct from v_depois then
    insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
    values (v_salao, auth.uid(), 'update', 'profissional_servicos', p_profissional_id,
            jsonb_build_object('profissional_id', p_profissional_id, 'servicos', v_antes),
            jsonb_build_object('profissional_id', p_profissional_id, 'servicos', v_depois));
  end if;
  return jsonb_array_length(v_depois);
end;
$function$;
