-- Ordem dos profissionais na agenda (pedido da dona, 03/12/2026).
-- Antes: sempre em ordem alfabética. Agora: cada profissional tem uma posição, que o dono muda com setas em "Quem atende".
-- Quem é cadastrado depois entra no fim da lista.

alter table public.profissionais add column ordem integer;
comment on column public.profissionais.ordem is 'Posição na agenda e na lista de Quem atende (menor = mais à esquerda/acima).';

-- Posição inicial = ordem alfabética de hoje (sem gerar um registro de auditoria por profissional).
alter table public.profissionais disable trigger auditar_profissionais;
update public.profissionais p
   set ordem = x.n
  from (select id, row_number() over (partition by salao_id order by lower(nome), id) as n from public.profissionais) x
 where p.id = x.id;
alter table public.profissionais enable trigger auditar_profissionais;

-- Quem é cadastrado depois entra no fim da lista.
create function privado.ordem_novo_profissional()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.ordem is null then
    select coalesce(max(p.ordem), 0) + 1 into new.ordem from public.profissionais p where p.salao_id = new.salao_id;
  end if;
  return new;
end;
$$;
revoke all on function privado.ordem_novo_profissional() from public;

create trigger ordem_novo_profissional
  before insert on public.profissionais
  for each row execute function privado.ordem_novo_profissional();

alter table public.profissionais alter column ordem set not null;
-- A posição só muda pela função abaixo (a permissão de alterar colunas continua só em nome, tipo, conta e ativo).

-- Sobe ou desce um profissional uma posição (troca de lugar com o vizinho ativo do mesmo tipo). Só o dono.
create function public.mover_profissional(p_profissional_id uuid, p_para_cima boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_eu      public.profissionais%rowtype;
  v_vizinho public.profissionais%rowtype;
begin
  select * into v_eu from public.profissionais where id = p_profissional_id for update;
  if not found or coalesce(privado.perfil_no_salao(v_eu.salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono pode mudar a ordem de quem atende.' using errcode = '42501';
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
$$;
revoke all on function public.mover_profissional(uuid, boolean) from public, anon;
grant execute on function public.mover_profissional(uuid, boolean) to authenticated;

-- A agenda passa a seguir a posição (desempate pelo nome).
create or replace function public.minhas_agendas(p_salao_id uuid)
returns table (id uuid, nome text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.nome
  from public.profissionais p
  where p.salao_id = p_salao_id
    and p.ativo
    and p.tipo = 'profissional'
    and p.id in (select privado.profissionais_visiveis(p_salao_id))
  order by p.ordem, lower(p.nome);
$$;
