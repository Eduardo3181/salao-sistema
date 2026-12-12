-- Permissões das colunas novas do agendamento online (item 3, 12/12/2026).
-- As tabelas liberam coluna por coluna; a RLS continua deixando só o dono gravar.
grant insert (espera_apos_min, duracao_espera_min, duracao_preparo_min) on public.servicos to authenticated;
grant update (espera_apos_min, duracao_espera_min, duracao_preparo_min) on public.servicos to authenticated;
grant update (mostrar_no_link) on public.profissionais to authenticated;
grant insert (almoco_inicio, almoco_fim) on public.horarios_funcionamento to authenticated;
grant update (almoco_inicio, almoco_fim) on public.horarios_funcionamento to authenticated;

