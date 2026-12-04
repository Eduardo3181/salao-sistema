-- Importar produtos de outro sistema (pedido da dona, 04/12/2026).
-- Mesmo padrão de importar_clientes e importar_servicos: só o dono, no máximo 2000 linhas,
-- produto com o mesmo nome de um já cadastrado é pulado. Se algo der errado, nada é gravado.

create function public.importar_produtos(p_salao_id uuid, p_linhas jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_linha     jsonb;
  v_inseridos integer := 0;
  v_ja_tinha  integer := 0;
begin
  if privado.perfil_no_salao(p_salao_id) is distinct from 'dono' then
    raise exception 'Só o dono pode importar produtos.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 2000 then
    raise exception 'Envie no máximo 2000 linhas por vez.' using errcode = '22023';
  end if;

  for v_linha in select * from jsonb_array_elements(p_linhas) loop
    if exists (
      select 1 from public.produtos p
      where p.salao_id = p_salao_id and lower(btrim(p.nome)) = lower(btrim(v_linha ->> 'nome'))
    ) then
      v_ja_tinha := v_ja_tinha + 1;
      continue;
    end if;

    insert into public.produtos (salao_id, nome, preco_centavos, custo_centavos)
    values (
      p_salao_id,
      btrim(v_linha ->> 'nome'),
      (v_linha ->> 'preco_centavos')::bigint,
      nullif(v_linha ->> 'custo_centavos', '')::bigint
    );
    v_inseridos := v_inseridos + 1;
  end loop;

  return jsonb_build_object('inseridos', v_inseridos, 'ja_existiam', v_ja_tinha);
end;
$$;
revoke all on function public.importar_produtos(uuid, jsonb) from public, anon;
grant execute on function public.importar_produtos(uuid, jsonb) to authenticated;
