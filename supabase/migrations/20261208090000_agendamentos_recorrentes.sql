-- Agendamentos que se repetem (pedido e decisões da dona, 08/12/2026):
--  * repetir: toda semana, a cada 15 dias ou todo mês (a cada 4 semanas, mantendo o dia da semana);
--  * a pessoa escolhe a data final (no máximo 6 meses depois do primeiro horário);
--  * antes de marcar, a tela mostra as datas com outra cliente, bloqueio ou folga e a pessoa decide
--    quais marcar: o banco recebe só a lista de datas escolhidas;
--  * cada data vira um agendamento comum (mesmas regras de criar_agendamento), ligados pela mesma "série";
--  * ao excluir um horário da série: "só este" ou "este e os próximos".

alter table public.agendamentos add column serie_id uuid;
alter table public.agendamentos add column repeticao text check (repeticao in ('semanal', 'quinzenal', 'mensal'));
alter table public.agendamentos add constraint agendamentos_serie_completa check ((serie_id is null) = (repeticao is null));
create index agendamentos_serie_idx on public.agendamentos (salao_id, serie_id) where serie_id is not null;
comment on column public.agendamentos.serie_id is 'Agendamentos marcados juntos com "Repetir" têm a mesma série.';
comment on column public.agendamentos.repeticao is 'semanal (7 dias), quinzenal (14 dias) ou mensal (a cada 4 semanas).';

-- ---------------------------------------------------------------------------
-- Porta: marcar com repetição. p_itens = os serviços do primeiro dia (como em criar_agendamento);
-- p_datas = os dias escolhidos (o primeiro dia sempre entra).
-- ---------------------------------------------------------------------------
create function public.criar_agendamentos_recorrentes(
  p_salao_id uuid,
  p_cliente_id uuid,
  p_itens jsonb,
  p_repeticao text,
  p_datas date[]
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_passo  integer;
  v_base   date;
  v_dia    date;
  v_serie  uuid := gen_random_uuid();
  v_ids    uuid[] := '{}';
  v_id     uuid;
  v_itens  jsonb;
  v_desloc integer;
begin
  v_passo := case p_repeticao when 'semanal' then 7 when 'quinzenal' then 14 when 'mensal' then 28 end;
  if v_passo is null then
    raise exception 'Escolha como repetir.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) not between 1 and 10 then
    raise exception 'Escolha de 1 a 10 serviços.' using errcode = '22023';
  end if;
  v_base := (select min(((x ->> 'inicio')::timestamptz at time zone 'America/Sao_Paulo')::date) from jsonb_array_elements(p_itens) x);
  if p_datas is null or cardinality(p_datas) < 1 or cardinality(p_datas) > 27 then
    raise exception 'Escolha de 1 a 27 datas.' using errcode = '22023';
  end if;
  if not (v_base = any (p_datas)) then
    raise exception 'O primeiro dia precisa estar entre as datas.' using errcode = '22023';
  end if;
  if (select count(distinct d) from unnest(p_datas) d) <> cardinality(p_datas) then
    raise exception 'Datas repetidas.' using errcode = '22023';
  end if;
  foreach v_dia in array p_datas loop
    if v_dia < v_base or v_dia > v_base + 183 or (v_dia - v_base) % v_passo <> 0 then
      raise exception 'Data fora da repetição escolhida (no máximo 6 meses).' using errcode = '22023';
    end if;
  end loop;

  for v_dia in select d from unnest(p_datas) d order by d loop
    v_desloc := v_dia - v_base;
    -- mesmos serviços, mesmo horário (de Brasília), v_desloc dias depois
    select jsonb_agg(
             x || jsonb_build_object('inicio',
               ((((x ->> 'inicio')::timestamptz at time zone 'America/Sao_Paulo') + make_interval(days => v_desloc))
                 at time zone 'America/Sao_Paulo')))
      into v_itens
    from jsonb_array_elements(p_itens) x;
    v_id := public.criar_agendamento(p_salao_id, p_cliente_id, v_itens);
    update public.agendamentos set serie_id = v_serie, repeticao = p_repeticao where id = v_id;
    v_ids := v_ids || v_id;
  end loop;

  return jsonb_build_object('serie_id', v_serie, 'agendamentos', to_jsonb(v_ids));
end;
$$;
revoke all on function public.criar_agendamentos_recorrentes(uuid, uuid, jsonb, text, date[]) from public, anon;
grant execute on function public.criar_agendamentos_recorrentes(uuid, uuid, jsonb, text, date[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Porta: excluir este horário e os próximos da mesma série (os que ainda estão marcados ou confirmados).
-- Usa a mesma regra de quem pode excluir (mudar_situacao_agendamento) em cada um.
-- ---------------------------------------------------------------------------
create function public.excluir_serie_a_partir(p_agendamento_id uuid, p_motivo public.motivo_cancelamento default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v       public.agendamentos;
  v_ini   timestamptz;
  v_qtd   integer := 0;
  x       record;
begin
  select * into v from public.agendamentos where id = p_agendamento_id;
  if v.id is null or not coalesce(privado.pode_mexer_agendamento(p_agendamento_id), false) then
    raise exception 'Você não pode alterar este agendamento.' using errcode = '42501';
  end if;
  if v.serie_id is null then
    raise exception 'Este horário não faz parte de uma repetição.' using errcode = '22023';
  end if;
  select min(i.inicio) into v_ini from public.agendamento_itens i where i.agendamento_id = v.id;

  for x in
    select a.id
    from public.agendamentos a
    where a.salao_id = v.salao_id and a.serie_id = v.serie_id
      and a.situacao in ('agendado', 'confirmado')
      and (a.id = v.id or (select min(i.inicio) from public.agendamento_itens i where i.agendamento_id = a.id) >= v_ini)
    order by (select min(i.inicio) from public.agendamento_itens i where i.agendamento_id = a.id)
  loop
    perform public.mudar_situacao_agendamento(x.id, 'cancelado', p_motivo);
    v_qtd := v_qtd + 1;
  end loop;
  return v_qtd;
end;
$$;
revoke all on function public.excluir_serie_a_partir(uuid, public.motivo_cancelamento) from public, anon;
grant execute on function public.excluir_serie_a_partir(uuid, public.motivo_cancelamento) to authenticated;
