-- Categoria e marca dos produtos (pedido da dona, 04/12/2026). Os dois são opcionais e de texto livre;
-- a tela sugere os que o salão já usa, para não criar "Shampoo" e "shampoos" separados.

alter table public.produtos
  add column categoria text check (categoria is null or char_length(btrim(categoria)) between 1 and 60),
  add column marca text check (marca is null or char_length(btrim(marca)) between 1 and 60);
comment on column public.produtos.categoria is 'Categoria do produto (ex.: Cabelo, Unhas). Opcional.';
comment on column public.produtos.marca is 'Marca do produto (ex.: Wella). Opcional.';

-- Mesmas regras das outras colunas: a equipe vê; só o dono grava (as políticas de RLS já valem para a tabela toda).
grant select (categoria, marca) on public.produtos to authenticated;
grant insert (categoria, marca) on public.produtos to authenticated;
grant update (categoria, marca) on public.produtos to authenticated;

-- A importação de produtos passa a gravar categoria e marca, quando a planilha tiver.
create or replace function public.importar_produtos(p_salao_id uuid, p_linhas jsonb)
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

    insert into public.produtos (salao_id, nome, preco_centavos, custo_centavos, categoria, marca)
    values (
      p_salao_id,
      btrim(v_linha ->> 'nome'),
      (v_linha ->> 'preco_centavos')::bigint,
      nullif(v_linha ->> 'custo_centavos', '')::bigint,
      nullif(btrim(coalesce(v_linha ->> 'categoria', '')), ''),
      nullif(btrim(coalesce(v_linha ->> 'marca', '')), '')
    );
    v_inseridos := v_inseridos + 1;
  end loop;

  return jsonb_build_object('inseridos', v_inseridos, 'ja_existiam', v_ja_tinha);
end;
$$;
