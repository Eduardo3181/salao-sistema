-- Ajustes do agendamento online pedidos pela dona (13/12/2026):
-- 1. O dono escolhe quais serviços aparecem no link (servicos.mostrar_no_link; padrão: aparece).
-- 3. Decisão da dona (13/12/2026, "opção A"): profissional nova e serviço novo começam SEM marcação
--    (antes começavam com tudo marcado, e assim uma manicure ficou com "Luzes"). O dono marca o que cada
--    profissional faz; a tela ganha um atalho por categoria. As marcações de hoje continuam como estão.
-- (O item 2, lupa para buscar serviço, é só na tela.)

alter table public.servicos add column mostrar_no_link boolean not null default true;
comment on column public.servicos.mostrar_no_link is 'O serviço aparece no agendamento online (link público).';
grant insert (mostrar_no_link) on public.servicos to authenticated;
grant update (mostrar_no_link) on public.servicos to authenticated;

-- Fim da marcação automática.
drop trigger marcar_servico_para_todas on public.servicos;
drop function privado.marcar_servico_para_todas();
drop trigger marcar_todos_os_servicos on public.profissionais;
drop function privado.marcar_todos_os_servicos();

-- Página pública: só serviços liberados para o link.
create or replace function public.link_salao(p_slug text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_slug  text := lower(btrim(coalesce(p_slug, '')));
  v_cfg   public.configuracao_online;
  v_nome  text;
  v_ativo boolean;
  v_novo  text;
begin
  if char_length(v_slug) > 60 then
    return jsonb_build_object('situacao', 'nao_encontrado');
  end if;

  select c.* into v_cfg from public.configuracao_online c where c.slug = v_slug;
  if v_cfg.salao_id is null then
    -- Endereço antigo ainda válido: manda para o novo.
    select c.slug into v_novo
    from public.configuracao_online_slugs_antigos a
    join public.configuracao_online c on c.salao_id = a.salao_id
    where a.slug = v_slug and a.valido_ate > now();
    if v_novo is not null then
      return jsonb_build_object('situacao', 'redirecionar', 'slug_atual', v_novo);
    end if;
    return jsonb_build_object('situacao', 'nao_encontrado');
  end if;

  select s.nome, s.status = 'ativo' into v_nome, v_ativo from public.saloes s where s.id = v_cfg.salao_id;
  if not v_cfg.ativo or not v_ativo then
    return jsonb_build_object('situacao', 'desligado', 'nome', v_nome, 'logo_path', v_cfg.logo_path);
  end if;

  return jsonb_build_object(
    'situacao', 'ativo',
    'slug', v_cfg.slug,
    'nome', v_nome,
    'logo_path', v_cfg.logo_path,
    'mostrar_preco', v_cfg.mostrar_preco,
    'agrupar_categoria', v_cfg.agrupar_categoria,
    'janela_max_dias', v_cfg.janela_max_dias,
    'antecedencia_min_h', v_cfg.antecedencia_min_h,
    'cancelamento_min_h', v_cfg.cancelamento_min_h,
    'hoje', privado.hoje_brasilia(),
    -- Serviços ativos, liberados para o link, que pelo menos uma profissional do link faz.
    'servicos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', sv.id,
               'nome', sv.nome,
               'categoria', cat.nome,
               'duracao_min', sv.duracao_min,
               'preco_centavos', case when v_cfg.mostrar_preco then sv.preco_centavos end)
             order by cat.nome, sv.nome)
      from public.servicos sv
      join public.categorias_servico cat on cat.salao_id = sv.salao_id and cat.id = sv.categoria_id
      where sv.salao_id = v_cfg.salao_id and sv.ativo and sv.mostrar_no_link
        and exists (select 1 from public.profissional_servicos ps
                    join public.profissionais p on p.salao_id = ps.salao_id and p.id = ps.profissional_id
                    where ps.salao_id = sv.salao_id and ps.servico_id = sv.id
                      and p.ativo and p.tipo = 'profissional' and p.mostrar_no_link)
    ), '[]'::jsonb),
    -- Profissionais do link, com os serviços que fazem (e duração/preço próprios).
    'profissionais', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id,
               'nome', p.nome,
               'servicos', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', ps.servico_id,
                          'duracao_min', ps.duracao_min,
                          'preco_centavos', case when v_cfg.mostrar_preco then ps.preco_centavos end))
                 from public.profissional_servicos ps
                 join public.servicos sv on sv.salao_id = ps.salao_id and sv.id = ps.servico_id and sv.ativo and sv.mostrar_no_link
                 where ps.salao_id = p.salao_id and ps.profissional_id = p.id
               ), '[]'::jsonb))
             order by p.ordem nulls last, p.nome)
      from public.profissionais p
      where p.salao_id = v_cfg.salao_id and p.ativo and p.tipo = 'profissional' and p.mostrar_no_link
    ), '[]'::jsonb)
  );
end;
$$;

-- Horários do link: carrinho com serviço fora do link não tem horário.
create or replace function public.link_horarios(p_slug text, p_servicos uuid[], p_dia date, p_profissional_id uuid default null)
returns table (profissional_id uuid, inicio timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_salao uuid := privado.salao_do_link(p_slug);
begin
  if v_salao is null or p_servicos is null or cardinality(p_servicos) not between 1 and 10 or p_dia is null then
    return;
  end if;
  if exists (select 1 from unnest(p_servicos) x(id)
             where not exists (select 1 from public.servicos s where s.salao_id = v_salao and s.id = x.id and s.mostrar_no_link)) then
    return;
  end if;
  return query
    select h.profissional_id, h.inicio
    from privado.horarios_livres(v_salao, p_servicos, p_dia, p_profissional_id) h;
end;
$$;

-- Pedido e remarcação pelo link: confere de novo que os serviços estão liberados.
create or replace function privado.gravar_itens_online(p_salao_id uuid, p_agendamento_id uuid, p_servicos uuid[], p_profissional_id uuid, p_inicio timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_srv record;
  v_pos integer := 0;
  v_ini timestamptz;
begin
  -- Serviço que o salão tirou do link não entra pelo link.
  if exists (select 1 from unnest(p_servicos) x(id)
             where not exists (select 1 from public.servicos s where s.salao_id = p_salao_id and s.id = x.id and s.mostrar_no_link)) then
    raise exception 'Este horário não está mais disponível. Escolha outro.' using errcode = '23P01';
  end if;
  if not exists (select 1 from privado.horarios_livres(p_salao_id, p_servicos, (p_inicio at time zone 'America/Sao_Paulo')::date, p_profissional_id) h
                 where h.profissional_id = p_profissional_id and h.inicio = p_inicio) then
    raise exception 'Este horário não está mais disponível. Escolha outro.' using errcode = '23P01';
  end if;

  for v_srv in
    select x.id, coalesce(ps.duracao_min, s.duracao_min) as dur, s.duracao_preparo_min as prep,
           coalesce(ps.preco_centavos, s.preco_centavos) as preco
    from unnest(p_servicos) with ordinality x(id, ordem)
    join public.servicos s on s.salao_id = p_salao_id and s.id = x.id
    join public.profissional_servicos ps on ps.salao_id = p_salao_id and ps.profissional_id = p_profissional_id and ps.servico_id = x.id
    order by x.ordem
  loop
    v_ini := p_inicio + make_interval(mins => v_pos);
    insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
    values (p_salao_id, p_agendamento_id, v_srv.id, p_profissional_id, v_ini, v_ini + make_interval(mins => v_srv.dur + v_srv.prep), v_srv.preco);
    v_pos := v_pos + v_srv.dur + v_srv.prep;
  end loop;
end;
$$;
