-- Pedido da dona (17/12/2026): pagar a comanda com o crédito que a cliente deixou no salão.
-- (Valor novo do tipo fica num arquivo próprio: o banco só deixa usar depois de gravado.)
alter type public.forma_pagamento add value if not exists 'credito_cliente';
