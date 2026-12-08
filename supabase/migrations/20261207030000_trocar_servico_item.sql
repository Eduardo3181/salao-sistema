-- Trocar o serviço de um item da comanda (pedido da dona, 07/12/2026).
-- Ex.: a cliente marcou Secagem, mas fez Escova. Em vez de excluir e lançar outro item, troca o serviço:
--  * o item passa a ter o serviço novo, com o preço do cadastro (e sem desconto do item);
--  * se o item veio da agenda, o horário na agenda também passa para o serviço novo
--    (mesmo horário e profissional), e assim fica junto da comanda quando ela fechar;
--  * só com a comanda aberta; dono, recepção ou a profissional do próprio item;
--  * fica no histórico (auditoria das duas tabelas).

create function public.trocar_servico_item(p_item_id uuid, p_servico_id uuid)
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
  select s.preco_centavos into v_preco from public.servicos s where s.id = p_servico_id and s.salao_id = v_salao and s.ativo;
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
revoke all on function public.trocar_servico_item(uuid, uuid) from public, anon;
grant execute on function public.trocar_servico_item(uuid, uuid) to authenticated;
