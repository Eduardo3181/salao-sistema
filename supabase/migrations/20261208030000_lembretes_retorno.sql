-- Lembretes de retorno na ficha da cliente (pedido da dona, 08/12/2026).
-- Decisões da dona:
--  * O profissional escolhe a data (em semanas, meses ou data personalizada) e o sistema avisa NO DIA,
--    na tela Início, até alguém marcar "já avisei".
--  * Quem vê: o profissional que criou vê os dele; o dono e a recepção veem todos. Assistentes não.
--  * O aviso tem botão de WhatsApp para todos que veem o lembrete (inclusive o profissional,
--    que assim vê o telefone só dessa cliente). Se a cliente disse que não aceita mensagens, o botão não aparece.
--  * Vários lembretes por cliente, sem limite.
-- Apagar: o dono apaga qualquer um; os outros, só os que criaram. O histórico (audit_log) não guarda a nota.

create table public.clientes_lembretes (
  id                     uuid primary key default gen_random_uuid(),
  salao_id               uuid not null references public.saloes (id),
  cliente_id             uuid not null,
  data                   date not null,
  nota                   text check (nota is null or char_length(btrim(nota)) between 1 and 200),
  autor_id               uuid default auth.uid(),
  autor_profissional_id  uuid,
  avisado_em             timestamptz,
  avisado_por            uuid,
  criado_em              timestamptz not null default now(),
  unique (salao_id, id),
  foreign key (salao_id, cliente_id) references public.clientes (salao_id, id),
  foreign key (salao_id, autor_profissional_id) references public.profissionais (salao_id, id)
);
create index clientes_lembretes_cliente_idx on public.clientes_lembretes (salao_id, cliente_id, data);
create index clientes_lembretes_pendentes_idx on public.clientes_lembretes (salao_id, data) where avisado_em is null;
comment on table public.clientes_lembretes is 'Lembretes de retorno da cliente. Quem criou, dono e recepção veem. Nota fora do histórico.';

create function privado.auditar_lembrete_cliente()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha jsonb := to_jsonb(coalesce(new, old));
  v_resumo jsonb := jsonb_build_object('cliente_id', v_linha -> 'cliente_id', 'data', v_linha -> 'data',
                                       'avisado', (v_linha ->> 'avisado_em') is not null);
begin
  insert into public.audit_log (salao_id, user_id, acao, entidade, entidade_id, antes, depois)
  values (
    (v_linha ->> 'salao_id')::uuid, auth.uid(), lower(tg_op), tg_table_name, (v_linha ->> 'id')::uuid,
    case when tg_op <> 'INSERT' then jsonb_build_object('cliente_id', old.cliente_id, 'data', old.data, 'avisado', old.avisado_em is not null) end,
    case when tg_op <> 'DELETE' then v_resumo end);
  return null;
end;
$$;
revoke all on function privado.auditar_lembrete_cliente() from public;
create trigger auditar_clientes_lembretes after insert or update or delete on public.clientes_lembretes
  for each row execute function privado.auditar_lembrete_cliente();

alter table public.clientes_lembretes enable row level security;
revoke all on public.clientes_lembretes from anon, authenticated;
grant select on public.clientes_lembretes to authenticated;
create policy "quem criou, dono e recepção veem os lembretes" on public.clientes_lembretes
  for select to authenticated
  using (salao_id in (select privado.saloes_do_usuario())
         and (coalesce(privado.perfil_no_salao(salao_id) in ('dono', 'recepcao'), false)
              or (coalesce(privado.perfil_no_salao(salao_id) = 'profissional', false) and autor_id = auth.uid())));

-- Quem pode ver/mexer neste lembrete: dono e recepção em todos; profissional nos que criou.
create function privado.lembrete_visivel(p_lembrete_id uuid)
returns public.clientes_lembretes
language plpgsql stable security definer set search_path = ''
as $$
declare
  v public.clientes_lembretes;
  v_perfil text;
begin
  select * into v from public.clientes_lembretes where id = p_lembrete_id;
  v_perfil := privado.perfil_no_salao(v.salao_id);
  if v.id is null or not coalesce(v_perfil in ('dono', 'recepcao') or (v_perfil = 'profissional' and v.autor_id = auth.uid()), false) then
    raise exception 'Lembrete não encontrado.' using errcode = '42501';
  end if;
  return v;
end;
$$;
revoke all on function privado.lembrete_visivel(uuid) from public;

create function public.criar_lembrete_cliente(p_cliente_id uuid, p_data date, p_nota text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_cli public.clientes;
  v_id  uuid;
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
begin
  select * into v_cli from public.clientes where id = p_cliente_id;
  if v_cli.id is null or coalesce(privado.perfil_no_salao(v_cli.salao_id) in ('dono', 'recepcao', 'profissional'), false) is not true then
    raise exception 'Você não pode criar lembretes para esta cliente.' using errcode = '42501';
  end if;
  if v_cli.removido_em is not null then
    raise exception 'Os dados desta cliente foram apagados a pedido dela.' using errcode = '22023';
  end if;
  if p_data is null or p_data < privado.hoje_brasilia() or p_data > privado.hoje_brasilia() + 730 then
    raise exception 'Escolha uma data a partir de hoje (até 2 anos).' using errcode = '22023';
  end if;
  if char_length(coalesce(v_nota, '')) > 200 then
    raise exception 'A nota pode ter no máximo 200 letras.' using errcode = '22023';
  end if;
  insert into public.clientes_lembretes (salao_id, cliente_id, data, nota, autor_profissional_id)
  values (v_cli.salao_id, v_cli.id, p_data, v_nota, privado.meu_profissional_id(v_cli.salao_id))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.marcar_lembrete_avisado(p_lembrete_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.clientes_lembretes := privado.lembrete_visivel(p_lembrete_id);
begin
  if v.avisado_em is not null then
    raise exception 'Este lembrete já foi marcado como avisado.' using errcode = '22023';
  end if;
  update public.clientes_lembretes set avisado_em = now(), avisado_por = auth.uid() where id = v.id;
end;
$$;

create function public.apagar_lembrete_cliente(p_lembrete_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.clientes_lembretes := privado.lembrete_visivel(p_lembrete_id);
begin
  if not coalesce(privado.perfil_no_salao(v.salao_id) = 'dono' or v.autor_id = auth.uid(), false) then
    raise exception 'Só o dono ou quem criou pode apagar este lembrete.' using errcode = '42501';
  end if;
  delete from public.clientes_lembretes where id = v.id;
end;
$$;

-- Lista da tela Início: lembretes que chegaram (data de hoje ou antes) e ainda não foram avisados.
-- Traz o telefone (decisão da dona: quem vê o lembrete pode chamar a cliente) e se ela recusou mensagens.
create function public.lembretes_para_avisar(p_salao_id uuid)
returns table (id uuid, cliente_id uuid, cliente text, telefone text, recusou_mensagens boolean,
               data date, nota text, profissional text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_perfil text := privado.perfil_no_salao(p_salao_id);
begin
  if coalesce(v_perfil in ('dono', 'recepcao', 'profissional'), false) is not true then
    raise exception 'Sem acesso aos lembretes.' using errcode = '42501';
  end if;
  return query
    select l.id, c.id, c.nome, c.telefone,
           coalesce((select not a.aceitou from public.consentimentos_whatsapp a
                     where a.salao_id = c.salao_id and a.cliente_id = c.id
                     order by a.registrado_em desc limit 1), false),
           l.data, l.nota, p.nome
    from public.clientes_lembretes l
    join public.clientes c on c.id = l.cliente_id and c.salao_id = l.salao_id
    left join public.profissionais p on p.id = l.autor_profissional_id and p.salao_id = l.salao_id
    where l.salao_id = p_salao_id
      and l.avisado_em is null
      and l.data <= privado.hoje_brasilia()
      and c.removido_em is null
      and (v_perfil in ('dono', 'recepcao') or l.autor_id = auth.uid())
    order by l.data, lower(c.nome)
    limit 200;
end;
$$;

revoke all on function public.criar_lembrete_cliente(uuid, date, text) from public, anon;
revoke all on function public.marcar_lembrete_avisado(uuid) from public, anon;
revoke all on function public.apagar_lembrete_cliente(uuid) from public, anon;
revoke all on function public.lembretes_para_avisar(uuid) from public, anon;
grant execute on function public.criar_lembrete_cliente(uuid, date, text) to authenticated;
grant execute on function public.marcar_lembrete_avisado(uuid) to authenticated;
grant execute on function public.apagar_lembrete_cliente(uuid) to authenticated;
grant execute on function public.lembretes_para_avisar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- LGPD: apagar os dados da cliente apaga os lembretes; os dados entregues a ela trazem os lembretes.
-- ---------------------------------------------------------------------------
create or replace function public.remover_dados_cliente(p_salao_id uuid, p_cliente_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono pode apagar os dados de um cliente.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clientes where id = p_cliente_id and salao_id = p_salao_id) then
    raise exception 'Cliente não encontrado.' using errcode = '22023';
  end if;
  if exists (select 1 from public.clientes where id = p_cliente_id and removido_em is not null) then
    raise exception 'Os dados deste cliente já foram apagados.' using errcode = '22023';
  end if;

  delete from public.clientes_anotacoes where salao_id = p_salao_id and cliente_id = p_cliente_id;
  delete from public.clientes_lembretes where salao_id = p_salao_id and cliente_id = p_cliente_id;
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
$$;

create or replace function public.exportar_dados_cliente(p_salao_id uuid, p_cliente_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono pode baixar os dados de um cliente.' using errcode = '42501';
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
$$;
