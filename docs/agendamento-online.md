# Agendamento online: especificação para implantação

Data: 11/12/2026. Documento para o Claude Code implementar no sistema do salão.
Este texto define o comportamento. Não copie telas, textos ou identidade visual de outros sistemas: a referência do Salon Soft serve só para entender as funções.

Modelo recomendado: Opus 5.5 para as regras de horário e para o banco. Sonnet 5.5 para as telas.

## 1. Objetivo

A cliente marca sozinha pela página pública do salão, escolhendo um ou mais serviços, uma profissional e um horário realmente livre. O agendamento entra na agenda interna marcado como "online".

## 2. Fluxo da cliente

1. A cliente escolhe um ou mais serviços (carrinho).
2. O sistema soma a duração de todos e mostra o total de tempo e de preço.
3. A cliente escolhe a profissional, ou "qualquer uma disponível".
4. A lista mostra só os horários em que existe um bloco livre contínuo com a duração total.
5. A cliente informa nome e celular (WhatsApp).
6. O sistema envia um código de 6 dígitos ao WhatsApp. A cliente digita o código para confirmar o número.
7. Confirmação na tela, com opções de cancelar ou remarcar até o prazo do salão.

A confirmação pelo código é obrigatória. Digitar o número sem o código não confirma nada.

## 3. Regras de serviços

- Cada serviço tem: nome, categoria, preço, duração ativa, duração de espera (opcional) e duração de preparo (opcional, por exemplo 10 minutos de limpeza).
- Só a duração ativa e o preparo bloqueiam a profissional. A espera não bloqueia: a profissional pode atender outra cliente nesse tempo.
- A duração padrão fica no serviço (corte masculino: 30 minutos; reflexo: 60 minutos).
- Cada profissional pode ter duração e preço próprios para um serviço. Se não tiver, vale o padrão.

## 4. Regras de profissionais

- Cada profissional tem uma lista de serviços que ela realiza. Só aparecem para a cliente as profissionais que fazem **todos** os serviços do carrinho.
- Cada profissional tem horário semanal: dias de atendimento, início, fim, início e fim do almoço.
- Cada profissional tem uma chave "mostrar no link". Desligada, ela não aparece na página pública, mas continua cadastrada e na agenda interna.
- Assistentes não aparecem na agenda online. Elas não atendem cliente sozinhas.
- Um agendamento tem uma profissional só. Divisão entre profissionais fica para uma versão futura.

## 5. Configuração do salão

- Link público ativável e desativável, com endereço editável (slug único no sistema). Se o salão trocar o slug, o antigo redireciona por um tempo.
- Logomarca.
- Passo da grade de horários: 10, 15, 20, 30, 40, 45, 50 minutos, 1 hora, 1h30, 2 horas, 2h30, 3 horas, 3h30, 4 horas. Essa configuração é separada da duração dos serviços.
- Antecedência mínima (por exemplo, 2 horas) e janela máxima (por exemplo, 60 dias).
- Prazo de cancelamento pela cliente (por exemplo, 24 horas).
- Mostrar ou esconder preço dos serviços.
- Agrupar serviços por categoria.

## 6. Regras de horário (cálculo)

- Horário livre = horário de trabalho da profissional, menos almoço, menos agendamentos existentes, menos bloqueios, menos atendimentos em espera.
- Um horário só é oferecido se o bloco inteiro da duração total couber livre.
- A grade de horários é o passo para mostrar opções, não a duração do serviço. Com grade de 30 minutos e corte de 30, o horário das 10:00 é seguido do das 10:30.
- Fuso horário: America/Sao_Paulo. Guardar tudo em timestamptz.
- Feriados e folgas: bloqueios pontuais por data, criados pelo salão.

## 7. Modelo de dados sugerido

- `configuracao_online`: salao_id, slug (único), ativo, logo, passo_grade_min, mostrar_preco, agrupar_categoria, antecedencia_min_h, janela_max_dias, cancelamento_min_h.
- `servicos`: id, salao_id, nome, categoria, preco_centavos, duracao_ativa_min, duracao_espera_min, duracao_preparo_min, ativo.
- `profissionais`: id, salao_id, nome, mostrar_no_link.
- `profissional_servicos`: profissional_id, servico_id, duracao_min (nulo = usar padrão), preco_centavos (nulo = usar padrão).
- `horarios_semanais`: profissional_id, dia_semana, ativo, inicio, fim, almoco_inicio, almoco_fim.
- `bloqueios`: profissional_id, inicio, fim, motivo.
- `agendamentos`: id, salao_id, profissional_id, cliente_id, inicio, fim, status, origem (online ou interno), criado_em.
- `agendamento_itens`: agendamento_id, servico_id, ordem, inicio, fim.
- `codigos_verificacao`: telefone (guardado com hash), codigo (guardado com hash), expira_em, tentativas.

Dinheiro sempre em centavos, inteiro.

## 8. Regras de segurança e integridade

- **Conflito no banco, não só no código.** Use uma restrição de exclusão no PostgreSQL (extensão btree_gist) que impede dois agendamentos ativos com a mesma profissional e intervalos sobrepostos. Dois pedidos simultâneos não podem gravar o mesmo horário.
- **Página pública só lê horários livres e nomes de serviços.** Nunca mostra dados de outras clientes, nem a agenda completa.
- **Código de verificação**: validade curta (por exemplo, 10 minutos), limite de tentativas, sem reenvio ilimitado.
- **"Ver seus agendamentos"** exige o código a cada acesso, ou um link pessoal com validade. Nunca mostra agendamentos só com o número de telefone.
- **Limite de pedidos** por endereço e por número, e controle contra robôs (captcha ou equivalente).
- **LGPD**: pedir só nome e celular. Aviso de privacidade no formulário. Registrar o aceite.
- Segredos fora do código. Chave de administração nunca no navegador.
- Toda ação de cancelamento, remarcação e confirmação grava quem fez, quando e de onde.

## 9. Lembretes e status

- Lembrete automático antes do horário (por exemplo, 24 horas e 2 horas antes), por WhatsApp ou e-mail.
- Status do agendamento: agendado, confirmado, concluído, cancelado, falta.
- Falta registrada no histórico da cliente, sem bloqueio automático nesta versão.

## 10. Fora desta versão

- Sinal ou pagamento antecipado (Pix ou cartão).
- Integração direta com WhatsApp Business API.
- Lista de espera.
- Divisão de um agendamento entre duas profissionais.
- Domínio próprio por salão.

## 11. Testes obrigatórios

1. Dois pedidos simultâneos para o mesmo horário: só um é gravado.
2. Carrinho com serviço que a profissional não faz: a profissional não aparece.
3. Horário que cruza o almoço: não é oferecido.
4. Serviço de 60 minutos num horário com 30 livres: não é oferecido.
5. Serviço com espera: a profissional aparece livre durante a espera, conforme configurado.
6. Mudança de fuso e de horário de verão: horários continuam corretos em America/Sao_Paulo.
7. Código errado três vezes: bloqueio temporário e nova tentativa só depois.
8. Página pública de um salão não mostra dados de outro salão (teste de isolamento no banco).
9. Cancelamento fora do prazo: bloqueado, com mensagem clara.
10. Profissional com "mostrar no link" desligado: não aparece na página, mas continua na agenda interna.

## 12. Critério de pronto

- Todos os testes da seção 11 passam, com a saída dos testes registrada.
- Um agendamento de teste feito pelo link aparece na agenda interna como "online".
- Revisão de segurança da seção 8 feita por um modelo mais forte antes de usar com cliente real.
- Nenhum dado real de cliente em arquivos do projeto.

## 13. Ordem sugerida de implantação

1. Modelo de dados e restrição de conflito, com testes.
2. Cálculo de horários livres, com testes da seção 11.
3. Cadastro de serviços, profissionais e horários (telas internas).
4. Configuração do link público.
5. Página pública do cliente com carrinho.
6. Código de verificação pelo WhatsApp.
7. Área "ver seus agendamentos" protegida.
8. Lembretes.

## 14. Andamento e decisões (registro da implantação)

### Decisões da dona
- **11/12/2026: manter o encaixe na agenda da equipe.** A trava contra horário duplicado vale para o agendamento **online**: ele nunca é gravado em cima de horário ocupado (outro agendamento ativo ou bloqueio). A equipe continua podendo encaixar, inclusive em cima de um horário online. Por isso a trava não é uma restrição de exclusão (`btree_gist`), que proibiria o encaixe para todos. É um gatilho no banco que põe os pedidos da mesma profissional em fila (`pg_advisory_xact_lock`) e confere o horário. O efeito do teste 1 é o mesmo: dois pedidos simultâneos, só um grava.
- **11/12/2026:** só oferecer horários em que **todos** os serviços escolhidos cabem livres, somando a duração (já previsto nas seções 2 e 6; entra no item 2).

### Ajustes ao modelo da seção 7 (o sistema já tinha parte das tabelas)
- `agendamentos` ganhou `origem` (interno/online), que não muda depois de gravada. A situação continua com os valores de hoje (agendado, confirmado, chegou, concluído, faltou, cancelado).
- `agendamento_itens` (cada serviço tem profissional, início e fim) ganhou `espera_inicio`/`espera_fim`: nesse trecho a profissional fica livre.
- `servicos.duracao_min` é o tempo **total** do serviço (como sempre foi). Novas: `espera_apos_min` (quando a pausa começa), `duracao_espera_min` (quanto dura a pausa) e `duracao_preparo_min` (limpeza depois, ocupa a profissional). Ver decisão de 11/12/2026 abaixo.
- `profissionais.mostrar_no_link`. Assistentes nunca aparecem no link.
- `horarios_funcionamento` (já guardava o horário de cada profissional por dia da semana) ganhou `almoco_inicio`/`almoco_fim`.
- Tabelas novas: `profissional_servicos`, `configuracao_online`, `configuracao_online_slugs_antigos`, `codigos_verificacao` (telefone e código só como hash; ninguém lê direto).

### Item 1 (modelo de dados e trava): feito em 11/12/2026
- Migração `20261211100000_agendamento_online_base.sql`; testes em `tests/agendamento-online-base.test.ts` (12 testes).
- Seção 11, teste 1 (dois pedidos simultâneos, com duas conexões de verdade): passa.
- Seção 11, teste 8 (isolamento entre salões nas tabelas novas): passa.

- **11/12/2026: a pausa fica no meio do serviço** ("volta para finalizar"). Exemplo da dona: definição da cor e aplicação 30 min, pausa 35 min, depois lavar e finalizar. A profissional fica livre só na pausa. A pausa de cada atendimento é preenchida sozinha pelo cadastro do serviço, venha ele da equipe, da repetição ou do link.

### Item 2 (cálculo dos horários livres): feito em 12/12/2026
- Migração `20261212090000_horarios_livres_online.sql`, com a função `privado.horarios_livres(salão, serviços na ordem, dia, profissional ou nulo = qualquer uma)`. Só o servidor a usa; a página pública (item 5) é que vai chamá-la.
- Regras: horário do dia da profissional (se ela tiver horário próprio cadastrado; senão, o do salão), menos almoço, atendimentos ativos (menos as pausas deles) e bloqueios. Os serviços do carrinho vão um depois do outro, com a duração própria da profissional quando houver. Só é oferecido o horário em que **todos** cabem. A grade anda no passo configurado a partir da abertura. Também valem a antecedência mínima e a janela máxima.
- Testes em `tests/horarios-livres-online.test.ts` (15 testes). Seção 11, testes 2, 3, 4, 5, 6 e 10: passam.
- Observação: o preparo é somado nos pedidos online. Nos atendimentos marcados pela equipe, só conta se a equipe marcar o tempo com ele.

### Item 3 (cadastro de serviços, profissionais e horários): feito em 12/12/2026
- **(Substituída em 13/12/2026, ver abaixo.)** Decisão da dona (12/12/2026): todos os serviços começam marcados para todas as profissionais (inclusive as que já existiam). Serviço novo entra marcado para todas, e profissional nova já sai fazendo todos. Assistentes ficam de fora. Essas marcações automáticas não vão para o registro de atividades. A alteração feita pelo dono vai, numa linha só, com o antes e o depois.
- **Telas:**
  - Serviços → editar: "Tem pausa no meio" (quando começa e quanto dura) e "Limpeza ou preparo depois".
  - Quem atende → editar profissional → **Agendamento online**: "Aparece no link" e a lista de serviços por categoria, com duração e preço próprios opcionais (marcar e desmarcar todos).
  - Horários do salão (Configurações) e da profissional: **Almoço** por dia.
- Migrações `20261212100000_servicos_por_profissional.sql`, `20261212110000_permissoes_colunas_online.sql` e `20261212120000_almoco_inicio_e_fim.sql` (corrige a regra do almoço, que aceitava início sem fim). Testes em `tests/servicos-por-profissional.test.ts` (10 testes).
- Conferido na tela com um salão de teste: salvar serviços da profissional, pausa da coloração e almoço. O cálculo devolveu os horários certos (a coloração não cruza o almoço).

### Tempo e preço próprios na agenda e na comanda: feito em 12/12/2026
- Decisão da dona ("Sim, nos dois"): a duração e o preço próprios da profissional valem no link, ao marcar na agenda da equipe e ao lançar na comanda.
- Marcar horário: a tela mostra o preço e a duração da profissional escolhida; trocar de profissional troca os dois.
- Remarcar o horário para outra profissional (antes de virar comanda) leva o preço dela.
- Comanda: ao escolher serviço e profissional, o preço sugerido é o dela. A própria profissional lança no preço dela sem precisar de permissão para mudar preço. "Trocar serviço" usa o preço da profissional do item.
- O que já foi lançado não muda quando o preço próprio for alterado depois.

### Item 4 (configuração do link público): feito em 12/12/2026
- Tela: Configurações → **Link de agendamento**. Ali ficam: ligar/desligar (começa desligado), endereço (sugerido a partir do nome do salão), logomarca, de quanto em quanto tempo mostrar os horários, antecedência mínima, até quantos dias à frente, prazo para a cliente desmarcar, mostrar preço e separar por categoria.
- Endereço: só letras minúsculas, números e hífen, único no sistema. Ao trocar, o antigo fica reservado para o salão e redireciona por **90 dias** (a página pública, no item 5, é que faz o redirecionamento). Depois disso fica livre.
- Logomarca: PNG, JPG ou WEBP até 1 MB, guardada no Storage (pasta `logos`, uma pasta por salão). Só o dono envia, troca ou apaga, e só na pasta do próprio salão. SVG não é aceito (pode carregar código). A logomarca antiga é apagada ao trocar.
- Só o dono grava (função `salvar_configuracao_online`). Toda mudança vai para o registro de atividades, e salvar sem mudar nada não cria linha.
- Migrações `20261212140000_configuracao_link_publico.sql` e `20261212150000_corrige_salvar_configuracao_online.sql`. Testes em `tests/configuracao-link-publico.test.ts` (14 testes, incluindo isolamento entre salões e a logomarca) e `tests/link-online.test.ts`.
- A aba "Recentes" (últimos agendamentos online) fica para depois do item 5, quando existirem agendamentos pelo link.

### Item 5 (página pública com carrinho): feito em 12/12/2026
- Endereço: `/agendar/<endereço do salão>`, sem login. Passos: escolher um ou mais serviços (com total de tempo e preço), escolher o profissional ou "Qualquer profissional disponível", escolher o dia e o horário (separados em manhã, tarde e noite) e conferir o pedido.
- Só aparecem profissionais que fazem **todos** os serviços escolhidos. Com profissional escolhido, valem o tempo e o preço próprios dele. Em "qualquer um", cada horário fica com o primeiro profissional livre, na ordem do salão.
- Link desligado ou salão suspenso: mensagem de agendamento fechado. Endereço antigo: leva ao novo. Endereço desconhecido: "Endereço não encontrado".
- A página só lê pelo banco o que pode mostrar (funções `link_salao` e `link_horarios`): nome e logomarca do salão, serviços, profissionais do link e horários livres. Visitante continua sem ler as tabelas.
- O botão "Confirmar" ainda fica desligado: nome, celular e o código do WhatsApp entram no item 6.
- Migração `20261212160000_pagina_publica_link.sql`. Testes em `tests/pagina-publica-link.test.ts` (10 testes; seção 11, testes 8 e 10) e `tests/carrinho-online.test.ts` (contas do carrinho).
- Corrigido junto: o sistema tratava `/agendar` como se fosse a agenda interna (que exige login), porque o nome começa igual.

### Mudança na confirmação (decisão da dona, 12/12/2026): sem código obrigatório
- O link fica onde o salão quiser (site, Instagram, Google). A cliente confirma com **nome e celular**, sem código. Isto substitui a regra da seção 2 ("A confirmação pelo código é obrigatória").
- **Cada salão escolhe** na tela do link como o pedido entra na agenda: **direto como agendado** (padrão) ou **aguardando confirmação** (o salão confere e confirma; pode avisar a cliente pelo botão do WhatsApp, grátis e manual).
- No fim, a cliente vê "Agendamento feito" e um **link pessoal** (com validade) para ver, desmarcar ou remarcar dentro do prazo. Isso cumpre a seção 8: ninguém vê agendamentos só digitando o telefone.
- Proteções no lugar do código: verificação contra robôs, limite de pedidos por celular e por aparelho, e o salão pode cancelar pedido suspeito (o horário volta a ficar livre).
- Quem contratar a Meta por conta própria pode ligar o código pelo WhatsApp como extra.

### Nova ordem dos itens 6 a 8 (substitui a seção 13 a partir do item 6)
6. Confirmação do pedido: nome e celular, como entra na agenda (escolha do salão), proteções contra robôs e limites, gravação na agenda como "online".
7. Link pessoal da cliente: ver, desmarcar e remarcar dentro do prazo (seção 11, teste 9).
8. Mensagens: botão do WhatsApp com mensagem pronta (confirmação, lembrete) e, opcional, ligar a API da Meta do próprio salão (código e envio automático).

### Item 6 (confirmação do pedido): feito em 12/12/2026
- No fim da página, a cliente informa nome e celular e marca o aviso de privacidade (o aceite fica gravado no agendamento). A tela mostra "Agendamento feito" ou "Pedido enviado" (quando o salão escolheu conferir antes).
- Configurações → Link de agendamento → **Quando a cliente pede um horário**: "Entra direto na agenda" (padrão) ou "Entra aguardando confirmação".
- Agenda: horários do link têm a etiqueta **LINK**; os que aguardam, **AGUARDANDO**. No horário, o botão **Aceitar pedido** (para recusar, cancelar o horário). Mudar a situação também tira o "aguardando".
- A ficha da cliente é achada pelo celular; se não existir, é criada só com nome e celular.
- O servidor confere de novo que o horário está livre e grava com a chave de serviço (a cliente nunca grava direto no banco). Proteções: campo escondido e tempo mínimo contra robôs; no máximo 5 pedidos por celular por dia, 10 por aparelho por hora e 3 horários futuros pelo link por celular. Telefone e aparelho ficam só como resumo (hash) no registro de pedidos.
- Migração `20261212170000_pedido_online.sql`. Testes em `tests/pedido-online.test.ts` (13 testes, incluindo isolamento entre salões).
- Proteção mais forte contra robôs (Cloudflare Turnstile, grátis): pronta desde 14/12/2026, ver abaixo.

### Item 7 (link pessoal da cliente): feito em 12/12/2026
- Depois de pedir o horário, a cliente vê **"Guarde o seu link pessoal"** com os botões **Ver meu horário** e **Copiar link**. O endereço é `/meu-horario/<código>`: um código longo e secreto (desde o item 8, guardado numa tabela protegida que só o sistema lê, para o salão reenviar o mesmo link). Vale até um dia depois do horário.
- Pelo link a cliente vê salão, serviços, profissional, dia, hora, total (se o salão mostra preço) e a situação. **Não aparece** nome nem celular dela.
- **Desmarcar** (com confirmação) e **Remarcar** (mesmos serviços; escolhe profissional, dia e horário) só até o prazo do salão (Configurações → Link de agendamento → prazo para desmarcar). Fora do prazo, os botões somem e aparece "O prazo para desmarcar ou remarcar por aqui terminou… fale com o salão" (seção 11, teste 9).
- Remarcar desmarca o horário antigo (motivo "cliente desmarcou") e grava um novo; o mesmo link passa a mostrar o novo. Segue a escolha do salão (direto ou aguardando). Se o link do salão estiver desligado, a cliente ainda vê e desmarca, mas não remarca.
- Quem fez, quando e de onde: a mudança vai para o registro de atividades e para o registro de pedidos (com resumo do celular e do aparelho). Remarcar conta nos mesmos limites contra abuso.
- Migração `20261212180000_link_pessoal_cliente.sql`. Testes em `tests/link-pessoal.test.ts` (13 testes, incluindo o teste 9 e isolamento entre salões).
- O link ainda não é enviado por mensagem: isso entra no item 8 (botão do WhatsApp com mensagem pronta).

### Item 8, parte 1 (mensagem pronta pelo WhatsApp): feito em 12/12/2026
- Decisões da dona (12/12/2026): guardar o código do link pessoal numa área protegida, para reenviar o **mesmo** link; **todos** os horários (do link ou marcados pela equipe) podem levar o link; envio automático pela Meta fica para uma próxima etapa.
- Agenda → horário: faixa **Mensagem pronta** com **Enviar confirmação** e **Enviar lembrete** (só dono e recepção, que veem o celular). Abre o WhatsApp do salão com o texto pronto: serviços, profissional, dia e hora ("hoje"/"amanhã" quando for o caso) e o link pessoal com o prazo. O salão só aperta enviar: grátis e manual.
- Horário desmarcado ou que já passou: sem link na mensagem. Pedido aguardando: a faixa só aparece depois de aceitar.
- A validade do link acompanha o horário se a equipe remarcar na agenda (atualiza ao preparar a mensagem).
- Migração `20261212190000_mensagem_whatsapp.sql` (tabela protegida `links_pessoais`). Testes em `tests/mensagem-agendamento.test.ts` (7) e `tests/mensagem-whatsapp.test.ts` (6, o texto das mensagens).

### Item 8, parte 2 (próxima etapa): envio automático pela Meta
- Cada salão liga a própria conta da API oficial do WhatsApp (número, conta e cartão do salão). Exige aprovação dos textos pela Meta e um envio automático de lembretes. As chaves de cada salão ficam só no servidor e nunca voltam para a tela.

### Ajustes pedidos pela dona (13/12/2026)
- **Problema encontrado:** uma manicure aparecia para "Luzes" no link, porque todos começavam com todos os serviços marcados.
- **Decisão da dona (13/12/2026, substitui a de 12/12):** profissional nova e serviço novo começam **sem** marcação. O dono marca o que cada profissional faz em Profissionais → (nome) → Agendamento online. Cada categoria tem o atalho **"Marcar todos de (categoria)" / "Desmarcar (categoria)"**. Sem nenhum serviço marcado, aparece o aviso de que o profissional não aparece no link. As marcações que já existiam continuam como estavam: o dono ajusta cada profissional.
- **Serviços no link:** no cadastro do serviço, **"Aparece no agendamento online"** (vem marcado). Desmarcado, o serviço some do link, não tem horários e não entra por pedido, mas continua na agenda e na comanda. Na lista de Serviços aparece "fora do link".
- **Lupa:** a página pública tem o campo **"Buscar serviço"** (pelo nome do serviço ou da categoria, sem ligar para acento).
- Migração `20261213100000_servicos_no_link.sql`. Testes em `tests/servicos-no-link.test.ts` (5) e `tests/servicos-por-profissional.test.ts` (atualizado).

### Proteção extra contra robôs (Cloudflare Turnstile): feita em 14/12/2026
- Na confirmação do pedido aparece a caixinha da Cloudflare ("Confirme que você é humano"), que quase sempre se resolve sozinha. O servidor confere a resposta com a Cloudflare antes de gravar; sem ela, o pedido é recusado com "Não conseguimos confirmar que você não é um robô…".
- **Só liga com as chaves** nas variáveis de ambiente: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (pública) e `TURNSTILE_SECRET_KEY` (secreta, só no servidor). Sem as chaves, o agendamento funciona como antes (campo escondido, tempo mínimo e limites continuam valendo sempre).
- Testado na tela com as chaves de teste públicas da Cloudflare (uma que sempre aprova e outra que sempre recusa). Testes em `tests/turnstile.test.ts`.
- Para ligar: criar conta grátis na Cloudflare → Turnstile → adicionar o site (domínio do sistema) → copiar as duas chaves para as variáveis de ambiente da Vercel → publicar de novo.

### Em aberto para os próximos itens
- **Envio de mensagens (decisão da dona, 12/12/2026):** o KBLO360 **não paga** mensagens. Cada salão escolhe: (1) **manual e grátis**, com botão que abre o WhatsApp do próprio salão com a mensagem pronta; ou (2) **automático**, contratando a API oficial do WhatsApp na Meta por conta própria (número, conta e cartão do salão; cerca de R$ 0,035 por mensagem de código, lembrete ou confirmação). Nossa parte é deixar os dois caminhos prontos e fáceis de ligar. Ver abaixo como isso muda os itens 6 a 8.
- **Proteção contra robôs e limite de pedidos:** entram junto com o envio do código (item 6), que é quando algo é gravado. Hoje a página só mostra horários.
- **Vídeos de referência (11/12/2026):** o sistema antigo confirma só com nome e celular, sem código. Aqui o código continua obrigatório (seção 2), para ninguém marcar nem ver horários com o número de outra pessoa. Também tem a aba "Recentes" (últimos agendamentos online), que pode entrar no item 4.
