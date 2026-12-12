-- Almoço: início e fim juntos (a regra anterior deixava passar só o início, porque comparação com vazio não barra).
alter table public.horarios_funcionamento drop constraint horarios_almoco_valido;
alter table public.horarios_funcionamento add constraint horarios_almoco_valido check (
  (almoco_inicio is null and almoco_fim is null)
  or (almoco_inicio is not null and almoco_fim is not null
      and almoco_inicio >= abre and almoco_fim > almoco_inicio and almoco_fim <= fecha
      and extract(minute from almoco_inicio)::int % 5 = 0 and extract(minute from almoco_fim)::int % 5 = 0));
