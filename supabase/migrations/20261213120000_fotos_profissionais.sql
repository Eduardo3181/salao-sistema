-- Pedido da dona (13/12/2026): foto de cada profissional, mostrada na agenda ao lado do nome.
-- A foto é dado pessoal (LGPD): fica num local PRIVADO do Storage. Só a equipe do próprio salão vê
-- (por endereço temporário); só o gestor (perfil "dono") envia, troca e apaga. Não aparece no link público.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-profissionais', 'fotos-profissionais', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

alter table public.profissionais
  add column foto_path text,
  add constraint profissionais_foto_na_pasta_do_salao
    check (foto_path is null or (foto_path ~ ('^' || salao_id::text || '/[A-Za-z0-9._-]+$') and foto_path !~ '\.\.'));
comment on column public.profissionais.foto_path is 'Foto do profissional no Storage privado (pasta do salão). Só a equipe vê.';
grant update (foto_path) on public.profissionais to authenticated;

-- "A pasta é de um salão em que eu trabalho?" (nome de pasta que não é um id vira "não").
create function privado.equipe_da_pasta(p_pasta text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  return p_pasta::uuid in (select privado.saloes_do_usuario());
exception when invalid_text_representation then
  return false;
end;
$$;
revoke all on function privado.equipe_da_pasta(text) from public;
grant execute on function privado.equipe_da_pasta(text) to authenticated;

create policy "equipe vê as fotos dos profissionais" on storage.objects
  for select to authenticated
  using (bucket_id = 'fotos-profissionais' and privado.equipe_da_pasta((storage.foldername(name))[1]));
create policy "gestor envia foto de profissional" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fotos-profissionais' and privado.dono_da_pasta((storage.foldername(name))[1]));
create policy "gestor troca foto de profissional" on storage.objects
  for update to authenticated
  using (bucket_id = 'fotos-profissionais' and privado.dono_da_pasta((storage.foldername(name))[1]))
  with check (bucket_id = 'fotos-profissionais' and privado.dono_da_pasta((storage.foldername(name))[1]));
create policy "gestor apaga foto de profissional" on storage.objects
  for delete to authenticated
  using (bucket_id = 'fotos-profissionais' and privado.dono_da_pasta((storage.foldername(name))[1]));
