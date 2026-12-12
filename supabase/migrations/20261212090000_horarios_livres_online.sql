-- Agendamento online, item 2 da seção 13 de docs/agendamento-online.md (12/12/2026): cálculo dos horários livres.
--
-- Espera dentro do serviço (decisão da dona, 11/12/2026: "volta para finalizar"):
--   ex.: definição da cor e aplicação 30 min, pausa 35 min, depois lavar e finalizar.
--   servicos.duracao_min          = tempo TOTAL da cliente na cadeira (como sempre foi);
--   servicos.espera_apos_min      = quando a pausa começa (minutos depois do início; ex.: 30);
--   servicos.duracao_espera_min   = quanto dura a pausa (ex.: 35). Na pausa a profissional fica livre.
--   A pausa precisa terminar antes do fim do serviço (sobra a finalização).
--   servicos.duracao_preparo_min  = limpeza/preparo depois do serviço: ocupa a profissional.
--
-- Regra pedida pela dona: só oferecer horários em que TODOS os serviços escolhidos cabem livres,
-- um depois do outro, com a mesma profissional.

alter table public.servicos
  add column espera_apos_min integer not null default 0 check (espera_apos_min between 0 and 720),
  add constraint servicos_espera_cabe check (
    duracao_espera_min = 0 or (espera_apos_min > 0 and espera_apos_min + duracao_espera_min < duracao_min));
comment on column public.servicos.duracao_min is 'Tempo total do serviço (com a pausa, se houver), em minutos.';
comment on column public.servicos.espera_apos_min is 'Minutos depois do início em que começa a pausa (produto agindo). 0 = sem pausa.';
comment on column public.servicos.duracao_espera_min is 'Duração da pausa: a profissional pode atender outra cliente. Depois dela vem a finalização.';

-- ---------------------------------------------------------------------------
-- Toda vez que um serviço entra na agenda (pela equipe, por repetição ou pelo link),
-- o trecho de pausa é preenchido a partir do cadastro do serviço.
-- Se a duração marcada não comportar a pausa (ex.: encurtada na mão), fica sem pausa.
-- ---------------------------------------------------------------------------
create function privado.preencher_espera_item()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_apos   integer;
  v_espera integer;
begin
  select s.espera_apos_min, s.duracao_espera_min into v_apos, v_espera
  from public.servicos s where s.id = new.servico_id and s.salao_id = new.salao_id;
  if coalesce(v_espera, 0) > 0
     and new.fim - new.inicio > make_interval(mins => v_apos + v_espera) then
    new.espera_inicio := new.inicio + make_interval(mins => v_apos);
    new.espera_fim := new.espera_inicio + make_interval(mins => v_espera);
  else
    new.espera_inicio := null;
    new.espera_fim := null;
  end if;
  return new;
end;
$$;
revoke all on function privado.preencher_espera_item() from public;

-- Nome começa com "a_" para rodar antes da trava do online (gatilhos rodam em ordem alfabética).
create trigger a_preencher_espera_item
  before insert or update of inicio, fim, servico_id on public.agendamento_itens
  for each row execute function privado.preencher_espera_item();

-- Itens já marcados de serviços que tenham pausa (hoje nenhum tem; fica por garantia).
update public.agendamento_itens set inicio = inicio
where servico_id in (select id from public.servicos where duracao_espera_min > 0);

-- ---------------------------------------------------------------------------
-- Cálculo: horários livres de um dia para uma lista de serviços (na ordem escolhida).
-- p_profissional_id nulo = "qualquer uma disponível" (devolve uma linha por profissional e horário).
-- p_agora existe para os testes simularem outra data; a tela pública sempre usa now().
-- Usado pela página pública (item 5), que é quem resolve o salão pelo endereço do link.
-- ---------------------------------------------------------------------------
create function privado.horarios_livres(
  p_salao_id        uuid,
  p_servicos        uuid[],
  p_dia             date,
  p_profissional_id uuid default null,
  p_agora           timestamptz default now())
returns table (profissional_id uuid, inicio timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_passo    integer := 30;
  v_antec    integer := 2;
  v_janela   integer := 60;
  v_hoje     date := (p_agora at time zone 'America/Sao_Paulo')::date;
  v_dow      integer := extract(dow from p_dia)::integer;
  v_prof     uuid;
  v_h        public.horarios_funcionamento;
  v_abre     timestamptz;
  v_fecha    timestamptz;
  v_livre    tstzmultirange;
  v_ocupado  tstzmultirange;
  v_ini      integer[];   -- trechos ocupados do pedido, em minutos desde o início
  v_fim      integer[];
  v_total    integer;
  v_pos      integer;
  v_srv      record;
  v_t        timestamptz;
  v_pedido   tstzmultirange;
  i          integer;
begin
  if p_servicos is null or cardinality(p_servicos) not between 1 and 10 then
    return;
  end if;

  select c.passo_grade_min, c.antecedencia_min_h, c.janela_max_dias into v_passo, v_antec, v_janela
  from public.configuracao_online c where c.salao_id = p_salao_id;
  v_passo := coalesce(v_passo, 30);
  v_antec := coalesce(v_antec, 2);
  v_janela := coalesce(v_janela, 60);

  if p_dia < v_hoje or p_dia > v_hoje + v_janela then
    return;
  end if;

  -- Todos os serviços precisam ser deste salão e estar ativos.
  if exists (select 1 from unnest(p_servicos) x(id)
             where not exists (select 1 from public.servicos s where s.id = x.id and s.salao_id = p_salao_id and s.ativo)) then
    return;
  end if;

  for v_prof in
    select p.id
    from public.profissionais p
    where p.salao_id = p_salao_id
      and p.ativo
      and p.tipo = 'profissional'            -- assistente não atende sozinha
      and p.mostrar_no_link
      and (p_profissional_id is null or p.id = p_profissional_id)
      and not exists (                       -- faz TODOS os serviços do carrinho
        select 1 from unnest(p_servicos) x(id)
        where not exists (select 1 from public.profissional_servicos ps
                          where ps.salao_id = p_salao_id and ps.profissional_id = p.id and ps.servico_id = x.id))
    order by p.ordem nulls last, p.nome
  loop
    -- Horário do dia: o próprio da profissional; se ela não tiver nenhum cadastrado, o do salão
    -- (mesma regra da agenda interna). Sem horário no dia = folga.
    if exists (select 1 from public.horarios_funcionamento h where h.salao_id = p_salao_id and h.profissional_id = v_prof) then
      select * into v_h from public.horarios_funcionamento h
      where h.salao_id = p_salao_id and h.profissional_id = v_prof and h.dia_semana = v_dow;
    else
      select * into v_h from public.horarios_funcionamento h
      where h.salao_id = p_salao_id and h.profissional_id is null and h.dia_semana = v_dow;
    end if;
    if not found then
      continue;
    end if;

    v_abre := (p_dia + v_h.abre) at time zone 'America/Sao_Paulo';
    v_fecha := (p_dia + v_h.fecha) at time zone 'America/Sao_Paulo';
    v_livre := tstzmultirange(tstzrange(v_abre, v_fecha));
    if v_h.almoco_inicio is not null then
      v_livre := v_livre - tstzmultirange(tstzrange((p_dia + v_h.almoco_inicio) at time zone 'America/Sao_Paulo',
                                                     (p_dia + v_h.almoco_fim) at time zone 'America/Sao_Paulo'));
    end if;

    -- Tira o que já está ocupado: atendimentos ativos (menos as pausas deles) e bloqueios.
    select range_agg(r) into v_ocupado
    from (
      select unnest(privado.ocupacao_item(o.inicio, o.fim, o.espera_inicio, o.espera_fim)) as r
      from public.agendamento_itens o
      join public.agendamentos a on a.id = o.agendamento_id and a.salao_id = o.salao_id
      where o.salao_id = p_salao_id and o.profissional_id = v_prof
        and a.situacao not in ('cancelado', 'faltou')
        and o.inicio < v_fecha and o.fim > v_abre
      union all
      select tstzrange(b.inicio, b.fim)
      from public.bloqueios b
      where b.salao_id = p_salao_id and (b.profissional_id is null or b.profissional_id = v_prof)
        and b.inicio < v_fecha and b.fim > v_abre
    ) t;
    if v_ocupado is not null then
      v_livre := v_livre - v_ocupado;
    end if;

    -- Trechos em que o pedido ocupa a profissional (serviços um depois do outro, na ordem escolhida).
    v_ini := '{}';
    v_fim := '{}';
    v_pos := 0;
    for v_srv in
      select coalesce(ps.duracao_min, s.duracao_min) as dur, s.duracao_preparo_min as prep,
             s.espera_apos_min as apos, s.duracao_espera_min as espera
      from unnest(p_servicos) with ordinality x(id, ordem)
      join public.servicos s on s.id = x.id
      join public.profissional_servicos ps on ps.salao_id = p_salao_id and ps.profissional_id = v_prof and ps.servico_id = x.id
      order by x.ordem
    loop
      if v_srv.espera > 0 and v_srv.apos + v_srv.espera < v_srv.dur then
        v_ini := v_ini || v_pos;
        v_fim := v_fim || (v_pos + v_srv.apos);
        v_ini := v_ini || (v_pos + v_srv.apos + v_srv.espera);
        v_fim := v_fim || (v_pos + v_srv.dur + v_srv.prep);
      else
        v_ini := v_ini || v_pos;
        v_fim := v_fim || (v_pos + v_srv.dur + v_srv.prep);
      end if;
      v_pos := v_pos + v_srv.dur + v_srv.prep;
    end loop;
    v_total := v_pos;

    -- Percorre a grade a partir da abertura.
    v_t := v_abre;
    while v_t + make_interval(mins => v_total) <= v_fecha loop
      if v_t >= p_agora + make_interval(hours => v_antec) then
        v_pedido := '{}';
        for i in 1 .. cardinality(v_ini) loop
          v_pedido := v_pedido + tstzmultirange(tstzrange(v_t + make_interval(mins => v_ini[i]), v_t + make_interval(mins => v_fim[i])));
        end loop;
        if v_pedido <@ v_livre then
          profissional_id := v_prof;
          inicio := v_t;
          return next;
        end if;
      end if;
      v_t := v_t + make_interval(mins => v_passo);
    end loop;
  end loop;
end;
$$;
revoke all on function privado.horarios_livres(uuid, uuid[], date, uuid, timestamptz) from public;
