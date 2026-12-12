-- Agendamento online, item 3 da seção 13 de docs/agendamento-online.md (12/12/2026):
-- serviços que cada profissional faz.
--
-- Decisão da dona (12/12/2026): cada profissional começa com TODOS os serviços marcados;
-- o dono só desmarca o que ela não faz. Serviço novo entra marcado para todas as profissionais,
-- e profissional nova já sai fazendo todos os serviços.

-- ---------------------------------------------------------------------------
-- 1. Marca tudo para quem já existe (sem encher o registro de atividades).
-- ---------------------------------------------------------------------------
alter table public.profissional_servicos disable trigger auditar_profissional_servicos;
insert into public.profissional_servicos (salao_id, profissional_id, servico_id)
select p.salao_id, p.id, s.id
from public.profissionais p
join public.servicos s on s.salao_id = p.salao_id
where p.tipo = 'profissional'
on conflict do nothing;
alter table public.profissional_servicos enable trigger auditar_profissional_servicos;

-- ---------------------------------------------------------------------------
-- 2. Daqui para a frente: serviço novo e profissional nova já entram marcados.
--    (Sem registro de atividade para essas marcações automáticas.)
-- ---------------------------------------------------------------------------
create function privado.marcar_servico_para_todas()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profissional_servicos (salao_id, profissional_id, servico_id)
  select new.salao_id, p.id, new.id
  from public.profissionais p
  where p.salao_id = new.salao_id and p.tipo = 'profissional'
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function privado.marcar_servico_para_todas() from public;

create trigger marcar_servico_para_todas
  after insert on public.servicos
  for each row execute function privado.marcar_servico_para_todas();

create function privado.marcar_todos_os_servicos()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.tipo = 'profissional' and (tg_op = 'INSERT' or old.tipo is distinct from 'profissional') then
    insert into public.profissional_servicos (salao_id, profissional_id, servico_id)
    select new.salao_id, new.id, s.id
    from public.servicos s
    where s.salao_id = new.salao_id
    on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function privado.marcar_todos_os_servicos() from public;

create trigger marcar_todos_os_servicos
  after insert or update of tipo on public.profissionais
  for each row execute function privado.marcar_todos_os_servicos();

-- O registro de atividades só guarda o que a pessoa mudou na mão (pela porta abaixo):
-- as marcações automáticas acima não precisam aparecer.
drop trigger auditar_profissional_servicos on public.profissional_servicos;

-- ---------------------------------------------------------------------------
-- 3. Porta: o dono salva a lista de serviços de uma profissional, com duração e preço próprios.
--    p_itens: [{servico_id, duracao_min (ou null), preco_centavos (ou null)}]. O que não vier é desmarcado.
--    Grava UMA linha no registro de atividades com o antes e o depois.
-- ---------------------------------------------------------------------------
create function public.salvar_servicos_profissional(p_profissional_id uuid, p_itens jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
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
    raise exception 'Só o dono escolhe os serviços de cada profissional.' using errcode = '42501';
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
$$;
revoke all on function public.salvar_servicos_profissional(uuid, jsonb) from public, anon;
grant execute on function public.salvar_servicos_profissional(uuid, jsonb) to authenticated;

