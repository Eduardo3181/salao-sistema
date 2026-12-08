-- "Observações" do cadastro e "Anotações" viram uma coisa só (pedido da dona, 08/12/2026).
-- Decisão da dona: só o dono e os profissionais veem (a recepção deixa de ver as observações).
-- 1) O que já estava em clientes.observacoes vira anotação (com a data do cadastro) e a coluna fica vazia.
-- 2) Daqui para frente, o que chegar em clientes.observacoes (planilha importada, por exemplo)
--    vira anotação na hora e a coluna volta a ficar vazia.
-- 3) A lista de clientes exportada pelo dono leva as anotações no lugar das observações.

insert into public.clientes_anotacoes (salao_id, cliente_id, texto, autor_id, criado_em)
select c.salao_id, c.id, left(btrim(c.observacoes), 2000), null, c.criado_em
from public.clientes c
where c.observacoes is not null and btrim(c.observacoes) <> '' and c.removido_em is null;

update public.clientes set observacoes = null where observacoes is not null;

create function privado.observacao_vira_anotacao()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if btrim(new.observacoes) <> '' and new.removido_em is null then
    insert into public.clientes_anotacoes (salao_id, cliente_id, texto, autor_profissional_id)
    values (new.salao_id, new.id, left(btrim(new.observacoes), 2000), privado.meu_profissional_id(new.salao_id));
  end if;
  update public.clientes set observacoes = null where salao_id = new.salao_id and id = new.id;
  return null;
end;
$$;
revoke all on function privado.observacao_vira_anotacao() from public;

create trigger observacao_vira_anotacao
  after insert or update of observacoes on public.clientes
  for each row when (new.observacoes is not null)
  execute function privado.observacao_vira_anotacao();

create or replace function public.exportar_clientes(p_salao_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  if coalesce(privado.perfil_no_salao(p_salao_id) = 'dono', false) is not true then
    raise exception 'Só o dono pode baixar a lista de clientes.' using errcode = '42501';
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
$$;
