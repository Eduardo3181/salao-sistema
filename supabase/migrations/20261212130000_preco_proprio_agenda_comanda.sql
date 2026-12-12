-- Preço próprio da profissional vale também na agenda da equipe e na comanda
-- (decisão da dona, 12/12/2026: "Sim, nos dois").
-- Onde o preço é decidido:
--   * marcar horário (criar_agendamento): preço e duração da profissional escolhida;
--   * remarcar para outra profissional ou trocar o serviço do horário: o preço do horário acompanha;
--   * lançar serviço na comanda (lancar_item_comanda): o "preço de tabela" passa a ser o da profissional,
--     então ela mesma pode lançar sem parecer que mudou o preço;
--   * trocar o serviço de um item da comanda (trocar_servico_item): preço da profissional do item.
-- O que já está lançado numa comanda não muda (o valor do item é guardado na hora).

create or replace function public.criar_agendamento(p_salao_id uuid, p_cliente_id uuid, p_itens jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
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
      raise exception 'Horário no passado só pode ser marcado pela recepção ou pelo dono.' using errcode = '42501';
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
$$;

create or replace function public.lancar_item_comanda(
  p_comanda_id uuid,
  p_tipo public.tipo_item_comanda,
  p_ref_id uuid,
  p_profissional_id uuid default null,
  p_quantidade integer default 1,
  p_preco_unitario bigint default null,
  p_desconto bigint default 0
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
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
    raise exception 'Você não pode mudar o preço nem dar desconto. Peça à recepção ou ao dono.' using errcode = '42501';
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
$$;

create or replace function public.trocar_servico_item(p_item_id uuid, p_servico_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item    public.comanda_itens;
  v_salao   uuid;
  v_perfil  public.perfil_usuario;
  v_preco   bigint;
begin
  select * into v_item from public.comanda_itens where id = p_item_id and removido_em is null for update;
  if v_item.id is null then
    raise exception 'Item não encontrado.' using errcode = '22023';
  end if;
  v_salao := privado.comanda_aberta(v_item.comanda_id);
  v_perfil := privado.perfil_no_salao(v_salao);

  if not coalesce(v_perfil in ('dono', 'recepcao')
          or (v_perfil = 'profissional' and v_item.profissional_id = privado.meu_profissional_id(v_salao)), false) then
    raise exception 'Você não pode alterar este item.' using errcode = '42501';
  end if;
  if v_item.tipo <> 'servico' then
    raise exception 'Só dá para trocar serviço.' using errcode = '22023';
  end if;
  -- Preço próprio da profissional do item, se ela tiver (decisão da dona, 12/12/2026).
  select coalesce(ps.preco_centavos, s.preco_centavos) into v_preco
  from public.servicos s
  left join public.profissional_servicos ps on ps.salao_id = s.salao_id and ps.servico_id = s.id and ps.profissional_id = v_item.profissional_id
  where s.id = p_servico_id and s.salao_id = v_salao and s.ativo;
  if v_preco is null then
    raise exception 'Serviço não encontrado neste salão.' using errcode = '22023';
  end if;
  if p_servico_id = v_item.servico_id then
    raise exception 'Escolha um serviço diferente.' using errcode = '22023';
  end if;

  update public.comanda_itens
  set servico_id = p_servico_id, preco_tabela_centavos = v_preco, preco_unitario_centavos = v_preco, desconto_centavos = 0
  where id = v_item.id;

  if v_item.agendamento_item_id is not null then
    update public.agendamento_itens
    set servico_id = p_servico_id, preco_centavos = v_preco
    where id = v_item.agendamento_item_id and salao_id = v_salao;
  end if;
end;
$$;

-- Horário remarcado para outra profissional (ou com o serviço trocado): o preço acompanha.
-- Só antes de virar comanda; depois, quem manda é o item da comanda.
create function privado.preco_do_horario()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.comanda_itens ci where ci.agendamento_item_id = new.id and ci.removido_em is null)
     and new.servico_id = old.servico_id then
    return new;
  end if;
  select coalesce(ps.preco_centavos, s.preco_centavos) into new.preco_centavos
  from public.servicos s
  left join public.profissional_servicos ps on ps.salao_id = s.salao_id and ps.servico_id = s.id and ps.profissional_id = new.profissional_id
  where s.id = new.servico_id and s.salao_id = new.salao_id;
  return new;
end;
$$;
revoke all on function privado.preco_do_horario() from public;

create trigger preco_do_horario
  before update of profissional_id, servico_id on public.agendamento_itens
  for each row
  when (old.profissional_id is distinct from new.profissional_id or old.servico_id is distinct from new.servico_id)
  execute function privado.preco_do_horario();
