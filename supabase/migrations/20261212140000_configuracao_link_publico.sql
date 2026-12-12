-- Agendamento online, item 4: configuração do link público (seção 5 de docs/agendamento-online.md).
--
-- * public.salvar_configuracao_online: só o dono grava. Cria a configuração na primeira vez.
--   Ao trocar o endereço (slug), o antigo fica reservado para o salão e redireciona por 90 dias.
--   Um endereço em uso (ou reservado) por outro salão não pode ser escolhido.
--   O registro de atividades já é feito pelo gatilho auditar_configuracao_online (item 1).
-- * Logomarca: pasta "logos" no Storage. Leitura pública (aparece na página do salão).
--   Só o dono grava, e só dentro da pasta do próprio salão (<salao_id>/...). PNG, JPG ou WEBP, até 1 MB.
--   SVG fica de fora (pode carregar código).

create function public.salvar_configuracao_online(p_salao_id uuid, p_config jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_atual public.configuracao_online;
  v_novo  public.configuracao_online;
  v_slug text := lower(trim(coalesce(p_config ->> 'slug', '')));
begin
  if coalesce(privado.perfil_no_salao(p_salao_id), '') <> 'dono' then
    raise exception 'Só o dono do salão altera o link de agendamento.' using errcode = '42501';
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
    cancelamento_min_h = v_novo.cancelamento_min_h, logo_path = v_novo.logo_path, atualizado_em = now()
  where c.salao_id = p_salao_id
    and (c.slug, c.ativo, c.passo_grade_min, c.mostrar_preco, c.agrupar_categoria, c.antecedencia_min_h,
         c.janela_max_dias, c.cancelamento_min_h, c.logo_path)
        is distinct from
        (v_novo.slug, v_novo.ativo, v_novo.passo_grade_min, v_novo.mostrar_preco, v_novo.agrupar_categoria,
         v_novo.antecedencia_min_h, v_novo.janela_max_dias, v_novo.cancelamento_min_h, v_novo.logo_path);
exception
  when check_violation then
    raise exception 'Algum valor está fora do permitido. Confira e tente de novo.' using errcode = '22023';
  when invalid_text_representation then
    raise exception 'Algum valor está em formato inválido. Confira e tente de novo.' using errcode = '22023';
end;
$$;
revoke all on function public.salvar_configuracao_online(uuid, jsonb) from public, anon;
grant execute on function public.salvar_configuracao_online(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Logomarca no Storage
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- "A pasta é de um salão em que sou dono?" (nome de pasta que não é um id vira "não").
create function privado.dono_da_pasta(p_pasta text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  return coalesce(privado.perfil_no_salao(p_pasta::uuid) = 'dono', false);
exception when invalid_text_representation then
  return false;
end;
$$;
revoke all on function privado.dono_da_pasta(text) from public;
grant execute on function privado.dono_da_pasta(text) to authenticated;

create policy "dono envia a logomarca do salão" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'logos' and privado.dono_da_pasta((storage.foldername(name))[1]));
create policy "dono troca a logomarca do salão" on storage.objects
  for update to authenticated
  using (bucket_id = 'logos' and privado.dono_da_pasta((storage.foldername(name))[1]))
  with check (bucket_id = 'logos' and privado.dono_da_pasta((storage.foldername(name))[1]));
create policy "dono apaga a logomarca do salão" on storage.objects
  for delete to authenticated
  using (bucket_id = 'logos' and privado.dono_da_pasta((storage.foldername(name))[1]));
-- O dono precisa ver os próprios arquivos para trocar e apagar (a leitura pública da imagem é pelo endereço público).
create policy "dono vê a logomarca do salão" on storage.objects
  for select to authenticated
  using (bucket_id = 'logos' and privado.dono_da_pasta((storage.foldername(name))[1]));
