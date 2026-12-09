-- Formas novas de pagamento (pedido da dona, 08/12/2026): Permuta e Dívida.
-- Ficam numa migração separada porque o Postgres só deixa usar um valor novo de enum
-- depois que a transação que o criou termina. As regras estão na migração seguinte.
alter type public.forma_pagamento add value if not exists 'permuta';
alter type public.forma_pagamento add value if not exists 'divida';
