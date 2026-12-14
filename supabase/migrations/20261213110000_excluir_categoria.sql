-- Pedido da dona (13/12/2026): opção de excluir categoria de serviços.
-- Só o dono, e só categoria vazia (sem nenhum serviço, ativo ou desativado): assim nenhum serviço fica
-- sem categoria e o histórico não muda. A exclusão vai para o registro de atividades (audit_log).

create function public.excluir_categoria(p_categoria_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_cat public.categorias_servico;
  v_n   integer;
begin
  select c.* into v_cat from public.categorias_servico c where c.id = p_categoria_id for update;
  if v_cat.id is null or privado.perfil_no_salao(v_cat.salao_id) is distinct from 'dono' then
    raise exception 'Só o dono do salão exclui categorias.' using errcode = '42501';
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
$$;
revoke all on function public.excluir_categoria(uuid) from public, anon;
grant execute on function public.excluir_categoria(uuid) to authenticated;
