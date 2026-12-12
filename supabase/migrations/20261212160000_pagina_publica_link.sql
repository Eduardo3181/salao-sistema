-- Agendamento online, item 5: dados da página pública do salão (sem login).
--
-- A página pública só lê o que a cliente precisa (seção 8 de docs/agendamento-online.md):
-- nome e logomarca do salão, serviços ativos (preço só se o salão quiser mostrar),
-- profissionais que aparecem no link e os horários livres. Nada de clientes, agenda ou valores internos.
--
-- * public.link_salao(slug): tudo o que a página precisa para montar o carrinho.
--     situacao: 'ativo' | 'desligado' | 'redirecionar' (endereço antigo; slug_atual diz o novo) | 'nao_encontrado'.
-- * public.link_horarios(slug, serviços, dia, profissional ou nulo): horários livres (usa privado.horarios_livres).
-- As duas só respondem com o link ligado e o salão ativo.

-- Salão do endereço, se o link estiver no ar.
create function privado.salao_do_link(p_slug text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select c.salao_id
  from public.configuracao_online c
  join public.saloes s on s.id = c.salao_id
  where c.slug = lower(btrim(p_slug)) and c.ativo and s.status = 'ativo';
$$;
revoke all on function privado.salao_do_link(text) from public;

create function public.link_salao(p_slug text)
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
    -- Serviços ativos que pelo menos uma profissional do link faz.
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
      where sv.salao_id = v_cfg.salao_id and sv.ativo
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
                 join public.servicos sv on sv.salao_id = ps.salao_id and sv.id = ps.servico_id and sv.ativo
                 where ps.salao_id = p.salao_id and ps.profissional_id = p.id
               ), '[]'::jsonb))
             order by p.ordem nulls last, p.nome)
      from public.profissionais p
      where p.salao_id = v_cfg.salao_id and p.ativo and p.tipo = 'profissional' and p.mostrar_no_link
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.link_salao(text) from public;
grant execute on function public.link_salao(text) to anon, authenticated;

create function public.link_horarios(p_slug text, p_servicos uuid[], p_dia date, p_profissional_id uuid default null)
returns table (profissional_id uuid, inicio timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_salao uuid := privado.salao_do_link(p_slug);
begin
  -- Link desligado, carrinho vazio ou grande demais: nenhum horário.
  if v_salao is null or p_servicos is null or cardinality(p_servicos) not between 1 and 10 or p_dia is null then
    return;
  end if;
  return query
    select h.profissional_id, h.inicio
    from privado.horarios_livres(v_salao, p_servicos, p_dia, p_profissional_id) h;
end;
$$;
revoke all on function public.link_horarios(text, uuid[], date, uuid) from public;
grant execute on function public.link_horarios(text, uuid[], date, uuid) to anon, authenticated;
