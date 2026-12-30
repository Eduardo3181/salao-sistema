# Decisões

## Empresa (16/11/2026)
- Abrir uma **SLU nova** só para o software, separada do salão (hoje Empresário Individual, CNAE principal 96.02-5-01). Motivo: proteção do patrimônio pessoal e da receita do salão, e facilidade de vender ou ter sócio no futuro.
- CNAE do software: 6203-1/00. A confirmar com o contador: anexo do Simples, fator R, pró-labore, mensalidade (R$ 221/mês informada).
- Abrir a SLU antes do primeiro cliente pago de fora do piloto.

## Produto
- Salões pequenos que pagam hoje cerca de R$ 60/mês e querem simplicidade. Referência de preço: Salon Soft R$ 59,90/mês.
- 2 a 3 planos fechados mais poucos add-ons. Recursos com custo por uso ficam como add-on.
- PWA primeiro; app de loja só se houver demanda.
- Recepção deve aprender a usar em cerca de 15 minutos (requisito de produto).

## Tecnologia (aprovada pela dona em 16/11/2026)
- Next.js + TypeScript, Supabase (PostgreSQL com RLS), Vercel, GitHub.
- Usar as contas que a dona já tem (GitHub, Supabase, Vercel), com **projetos novos e separados** do projeto anterior. Transferir para a empresa (SLU) quando ela for aberta.
- Supabase grátis permite 2 projetos ativos por conta; Vercel grátis (Hobby) é só para uso não comercial: trocar para plano pago antes de cobrar.
- Ativar verificação em duas etapas (2FA) nas três contas.
- Pasta do projeto: `C:\Projetos\salao`, fora do OneDrive (a sincronização trava com os arquivos do projeto).
- Projeto Supabase de **teste**: `salao-sistema-teste`, criado na região **us-east-1 (EUA)**. Só pode ter dados de mentira. O projeto de **produção** deve ser criado em **São Paulo (sa-east-1)**, por LGPD e velocidade (a região não muda depois).
- Migrações e testes rodam contra o projeto de teste (caminho escolhido pela dona, sem Docker). O endereço do banco com senha fica só no `.env.local`. Comandos: `npm run db:push` (aplica migrações) e `npm test` (testes; desfazem tudo no final).
- Endereço de teste publicado na Vercel: https://salao-sistema-olive.vercel.app (projeto `salao-sistema`, separado do projeto antigo `espaco-persona`). Publica sozinho a cada envio para o GitHub. Na Vercel só ficam a URL do Supabase e a chave pública; a senha do banco nunca vai para lá.
- Login por e-mail e senha (mínimo 8 caracteres), com confirmação de e-mail obrigatória. Depois do primeiro login a pessoa cadastra o salão e vira dona. Por enquanto cada pessoa usa um salão só (troca de salão fica para depois).
- O Supabase grátis envia poucos e-mails por hora e, sem um serviço de e-mail próprio (SMTP), só entrega para e-mails da equipe do projeto. Antes do piloto: configurar SMTP próprio e traduzir os modelos de e-mail para português.
- **Acesso da equipe por senha provisória** (decisão da dona, 16/11/2026): o dono cadastra nome, e-mail e perfil; o sistema cria a conta e mostra a senha provisória uma única vez; a pessoa é obrigada a criar a própria senha no primeiro acesso. Convite por e-mail fica para quando houver serviço de e-mail próprio (SMTP).
- Criar a conta de alguém da equipe usa a chave secreta do Supabase (`SUPABASE_SECRET_KEY`), só no servidor (`src/lib/supabase/admin.ts`, protegido com `server-only`). A ligação da pessoa ao salão é feita como o dono, para o banco conferir a permissão e registrar na auditoria.
- Tirar o acesso não apaga nada: marca a pessoa como inativa e ela deixa de ver o salão na hora. O acesso do dono não pode ser tirado pela tela.
- Perfis de acesso: `dono`, `recepcao`, `profissional`. Plano e status do salão só o sistema altera; o dono altera só o nome. Auditoria é escrita por gatilhos do banco e ninguém apaga.
- Plano pago do Supabase (backup diário) assim que houver dado real de cliente. Estimativa: cerca de US$ 45/mês somando Supabase Pro e Vercel Pro (conferir preços e termos de uso comercial).
- Novo projeto do zero; código antigo só como referência.

## Lançamento
- Usar no próprio salão, depois piloto com 3 a 5 salões conhecidos, e só então cobrar.
- Testar anúncios com R$ 500 a R$ 1.000 para medir o CAC antes de investir mais. Estimativas ainda não medidas: CAC cerca de R$ 200, cancelamento 5% ao mês.

## Etapa 2: cadastros (decisões da dona, 16/11/2026)
- Ficha do cliente: nome, telefone (WhatsApp), data de nascimento e observações. Sem CPF e sem endereço (LGPD: o mínimo necessário).
- Serviços e preços: só o dono cadastra e altera; recepção e profissionais só consultam.
- Preço único por serviço; o valor cobrado pode ser ajustado na comanda (Etapa 4).
- Clientes: dono e recepção sempre podem cadastrar e alterar. Profissionais dependem de uma chave nas Configurações do salão ("Profissionais podem cadastrar e alterar clientes"), desligada por padrão; cada salão decide. Mudança na chave vai para a auditoria.
- Ideia para depois (não pedida ainda): usar o mesmo tipo de chave para "Recepção pode alterar preços".
- Importação por planilha: construída e testada só com dados de mentira; clientes reais só no banco de produção (São Paulo).
- Nada é apagado nos cadastros: itens ficam inativos, para não alterar comandas e relatórios antigos.
- **Equipe ≠ Profissionais** (pedido da dona após teste, 16/11/2026): "Equipe" é só quem precisa entrar no sistema (opcional; salão de uma pessoa não adiciona ninguém). "Profissionais" é o cadastro de quem atende (agenda e comissão), sem exigir e-mail; a dona pode se cadastrar como profissional. Nada no primeiro acesso é obrigatório além de cadastrar o salão: o painel mostra "Primeiros passos" opcionais, para quem está testando não ficar presa.

## Acesso das profissionais pelo app (decisão da dona, 17/11/2026)
Profissionais (cabeleireiro, manicure, podólogo, maquiador etc.) usam o sistema pelo celular (o mesmo site, instalado como app/PWA) e podem:
- ver a **própria** agenda e **alterar os próprios** agendamentos;
- cadastrar cliente e agendar serviço a qualquer momento;
- abrir as comandas das **próprias** clientes e lançar serviços;
- consultar o **próprio** faturamento e as **próprias** comissões.
Não podem ver agendas, comandas, faturamento nem comissões de outras profissionais. O banco (RLS) deve garantir isso, com testes, nas Etapas 3, 4 e 5.
Cadastro em "Quem atende" continua possível sem e-mail; o acesso ao app pode ser dado depois (ligando a pessoa da Equipe ao cadastro).
Respostas da dona (17/11/2026):
- Chave "Profissionais podem cadastrar e alterar clientes" continua nas Configurações, mas começa **ligada**.
- A profissional busca clientes **só pelo nome** e **não vê o telefone**; verá o telefone apenas das clientes com comanda aberta com ela (Etapa 4). Ela pode informar o telefone ao cadastrar uma cliente nova, mas não lê nem altera depois (travado no banco).
- Assistente só usa o app se o dono der acesso (perfil "Assistente" na Equipe), e só para **ver a própria agenda e consultar a própria comissão**. Não vê clientes nem altera nada.
- Técnico: a leitura de clientes passa pela função clientes_do_salao, que esconde o telefone de quem não pode ver; a coluna telefone não pode ser lida diretamente por ninguém.

## Importação por planilha (17/11/2026)
- Só o dono importa. Aceita .xlsx e .csv (Excel brasileiro com ponto e vírgula). O arquivo é lido no navegador e não é guardado; só as linhas confirmadas vão para o banco.
- Prévia mostra linhas prontas e linhas com problema (com o motivo). Limite de 2000 linhas por vez.
- Clientes repetidas (mesmo telefone; ou, sem telefone, mesmo nome) e serviços repetidos (mesmo nome) são pulados. Categorias que não existem são criadas.
- Se qualquer linha for recusada pelo banco, nada é gravado (tudo ou nada).

## Etapa 3: agenda (decisões da dona, 17/11/2026)
1. Horário de funcionamento do salão por dia da semana; cada profissional pode ter horário próprio (sem horário próprio = segue o do salão).
2. Grade da agenda de **30 minutos fixos**.
3. Encaixe (dois horários ao mesmo tempo para a mesma profissional): permitido, **com aviso**.
4. Um agendamento pode ter vários serviços, cada um com sua profissional e seu horário, em sequência.
5. Situações: Agendado → Confirmado → Cliente chegou → Concluído; e Faltou, Cancelado.
6. Motivo ao cancelar: **o dono configura** (exigir ou não). Começa exigindo.
7. Bloqueios: dono e recepção bloqueiam qualquer agenda; a profissional bloqueia só a própria; feriado do salão, só o dono.
8. Assistente (com acesso dado pelo dono) vê a agenda das profissionais que ela ajuda; o dono escolhe quais.
9. Horário no passado: só dono e recepção, com aviso.
10. Aceite de WhatsApp na ficha da cliente: entra já nesta etapa (marcado por dono ou recepção, com data e histórico), para os lembretes de `docs/07-lembretes-whatsapp.md`.

## Referência do Salon Soft: o que entra (decisões da dona, 17/11/2026)
Base: `docs/referencia-salon-soft/` (só local, fora do GitHub; é referência de funções, não de visual).
1. **Saldo da cliente (crédito/débito, "fiado"): não entra.**
2. **Pacotes:** depois do lançamento.
3. **Permissões:** manter os perfis (dono, recepção, profissional, assistente) e criar uma chave nova nas Configurações só quando surgir a necessidade.
4. **Cadastro rápido de serviço** de dentro da agenda: sim (junto com a marcação de horário).
5. **Lista de aniversariantes do mês** (só consulta): já agora.
6. **Imprimir:** não; no lugar, baixar listas e relatórios em PDF ou planilha.
7. **Taxas do cartão por tipo** (débito, crédito à vista, crédito parcelado): Etapa 4.
8. **Suporte:** proposta em `docs/08-suporte.md`; perguntas da seção 9 feitas à dona.
9. **Acesso da equipe de suporte à conta do salão:** depois do lançamento.
Também: **alterar senha e "esqueci minha senha"** entram no MVP (segurança básica).

## Visual do sistema (decisão da dona, 17/11/2026)
- **Modelo A no computador + Modelo C no celular** (mesmo sistema, ajusta sozinho ao tamanho da tela).
- Computador: menu lateral claro com ícones e nomes; agenda em colunas por profissional, com inicial no topo, cores por situação com legenda, cinza fora do expediente, bloqueios listrados e linha da hora atual.
- Celular: barra embaixo (Início, Agenda, Comandas, Mais; Clientes fica em Mais, decisão da dona em 17/11/2026), agenda em lista com uma profissional por vez.
- Tom rosé e neutros; ícones da biblioteca gratuita Lucide (licença ISC), versão fixa com pelo menos 2 semanas de lançada.
- Referências estudadas (Salon Soft, Trinks, Avec, Graces, Belasis, Microvix) só para ideias de funções; nada de layout, cores, ícones ou textos copiados (regra 9).

## Comanda e pagamento (decisões da dona, 17/11/2026)
1. **Formas de pagamento:** Dinheiro, Pix, Débito, Crédito à vista e Crédito parcelado.
2. **Taxa do crédito parcelado:** uma taxa para cada número de parcelas (2x, 3x...), configurada pelo dono. Débito e crédito à vista têm uma taxa cada.
3. **Desconto:** por item e também no total da comanda.
4. **Quem dá desconto ou muda o preço:** chave nas Configurações (dono e recepção sempre; a chave libera as profissionais nos próprios serviços).
5. **Fechamento automático:** ao marcar **Concluído** na agenda, a comanda abre sozinha com os serviços; ao receber o valor total, a comanda fecha sozinha.
6. **Quem recebe e fecha a comanda:** chave nas Configurações (dono e recepção sempre; a chave libera as profissionais nas comandas das próprias clientes).
7. **Comanda sempre com cliente** (pode usar o cadastro rápido).
8. **Produtos:** nome, preço e custo agora. O **controle de estoque** continua em "Logo depois do MVP" (já estava na fila), para não atrasar o lançamento.
9. **Aviso de comandas antigas:** qualquer comanda aberta de um dia anterior.
10. **Reabrir comanda fechada ou excluir item:** dono e recepção, com motivo registrado no histórico (`audit_log`).

## Comissões (decisões da dona, 17/11/2026)
1. **Comissão da profissional:** % por profissional, com exceção por serviço. Precedência (a mais específica vence): profissional + serviço, depois serviço, depois profissional, depois padrão do salão.
2. **Produto vendido:** cada salão escolhe se gera comissão para quem vendeu (com % própria para produtos).
3. **Taxa do cartão:** cada salão escolhe nas Configurações. Se descontar, a comissão é calculada sobre o valor do item menos a parte da taxa que cabe a ele (rateio proporcional ao valor dos itens).
4. **Desconto no total da comanda:** não reduz a comissão; ela é calculada sobre o valor de cada item (o desconto geral fica por conta do salão).
5. **Assistentes:** o Espaço Persona hoje não usa; já usou fixo mensal + comissão. Os modelos de `04-comissoes-e-assistentes.md` ficam configuráveis por salão.
6. **Mais de uma assistente no mesmo serviço:** a parte das assistentes é calculada uma vez e dividida igualmente entre elas.
7. **Sobra de centavo:** fica com a profissional (na divisão entre assistentes, o centavo que sobra volta para quem paga a parte delas).
8. **Vales:** o dono escolhe, na hora de pagar, se desconta tudo, uma parte ou nada.
9. **Período de pagamento:** livre (o dono escolhe as datas), com atalhos para semana, quinzena e mês.
10. **Comprovante do pagamento:** PDF para baixar ou imprimir e a profissional assinar.
11. **Reabrir comanda com comissão já paga:** permitido; a diferença entra como ajuste (a mais ou a menos) no próximo pagamento.
12. **Extrato da profissional:** detalhe de cada serviço (valor, %, taxa descontada, parte da assistente).
13. **Onde a comissão é calculada (caminho A, aprovado em 17/11/2026):** no servidor do sistema, com o mesmo motor testado (`src/lib/comissoes.ts`). Só o servidor grava comissões (chave secreta, nunca no navegador); ninguém da equipe cria ou altera comissão "na mão". Se o cálculo falhar no fechamento (ex.: assistente sem regra configurada), a comanda fica com "comissão pendente" e o dono ou a recepção tocam em "Calcular comissão agora".
14. **Quem vê os valores de comissão:** o dono vê todos; cada profissional/assistente vê só os próprios. A recepção vê só que foram calculadas (sem valores). *Padrão adotado pelo sistema; a dona pode pedir para mudar.*
15. **Estorno:** reabrir a comanda não apaga nada; cria lançamentos negativos que anulam o cálculo anterior. Ao fechar de novo, calcula com a regra do dia.
16. **Extrato:** menu **Comissões**. O dono escolhe de quem ver; profissionais e assistentes veem só o próprio. Período livre com atalhos (esta semana, esta quinzena, este mês, mês passado), até 400 dias. Cada lançamento entra na data em que foi gravado; o estorno de uma comanda reaberta entra na data da reabertura. O assistente não vê o nome da cliente.
17. **Pagamento de comissões (17/11/2026):** o sistema só **registra** (meio e data); o Pix, a transferência ou o dinheiro são feitos pelo dono fora do sistema. Só o dono registra e cancela. Cada pagamento quita tudo o que está a pagar da pessoa até a data escolhida, inclusive estornos (ajuste); o valor é sempre a soma do extrato, nunca mais. Saldo zero ou negativo não é pago: fica para o próximo. Pagamento errado é **cancelado com motivo** (nada é apagado) e as comissões voltam a ficar a pagar. Vários profissionais podem ser pagos de uma vez.
   A data do pagamento não pode ser antes das comissões que ele quita, nem no futuro.
18. **Comprovante:** página para imprimir ou salvar em PDF pelo próprio navegador, com linha para assinatura à mão. É um recibo simples, **não é assinatura digital**; validade jurídica de assinatura é assunto para confirmar com o advogado. Pagamento cancelado aparece como CANCELADO, sem linha de assinatura.
19. **Vales (17/11/2026):** só o dono registra (valor, data e como foi dado); o sistema só anota. No pagamento da comissão o dono escolhe quanto descontar: tudo, uma parte ou nada (a tela já sugere tudo o que cabe). O desconto nunca passa dos vales em aberto nem do valor a pagar e usa primeiro o vale mais antigo. Vale errado é cancelado com motivo, só se ainda não foi descontado; cancelar o pagamento devolve o desconto ao vale. O comprovante mostra comissões, vale descontado e valor entregue. Cada profissional vê os próprios vales.

## Textos das telas (decisão da dona, 17/11/2026)
- Usar "os profissionais", "o profissional", "o assistente", que abrangem todos os gêneros (muitos homens trabalham na área).

## Caixa, despesas e relatórios (decisões da dona, 17/11/2026: "usar as recomendadas")
1. **Um caixa do salão por dia.**
2. **Troco inicial** informado sempre ao abrir (pode ser R$ 0).
3. **Fechamento:** conta o dinheiro em espécie; Pix e cartão aparecem para conferir com a maquininha/banco e marcar "conferido".
4. **Sobra ou falta** no fechamento exige motivo e fica no histórico.
5. **Abrir e fechar:** dono e recepção. *Reabrir caixa fechado: só o dono, com motivo (regra 6 de auditoria).*
6. **Comissão ou vale pago em dinheiro** sai do caixa do dia automaticamente (na data do pagamento/vale).
7. **Retirada de dinheiro** (banco, cofre) com motivo; também dá para registrar reforço (colocar dinheiro).
8. **Despesas:** contas a pagar com vencimento e aviso de "vence hoje / atrasada"; despesas fixas se repetem sozinhas todo mês.
9. **Categorias de despesa:** lista pronta (aluguel, água, luz, internet, produtos, salários, impostos, manutenção, marketing, outros), que o dono pode mudar.
10. **Resultado do mês:** pelo dinheiro que de fato entrou e saiu (regime de caixa).
11. **Quem vê:** o dono vê tudo; a recepção vê só o caixa do dia.
12. **Planilha:** Excel (.xlsx).
- **Como o resultado é calculado (17/11/2026):** entrou (pagamentos das comandas no período) − taxas do cartão − comissões entregues − vales dados − despesas pagas. Vendas por profissional e por item usam as comandas fechadas no período, pelo valor de cada item; o desconto no total da comanda aparece à parte. Comissões do período ainda não pagas aparecem como aviso, fora do resultado.
- **Baixar (18/11/2026):** relatório do período, caixa do dia, despesas do mês e extrato de comissões em PDF e Excel. Os arquivos são gerados na hora e não ficam guardados no servidor. Cada um só baixa o que já pode ver na tela.
- *Padrão adotado pelo sistema:* receber pagamento não depende do caixa estar aberto (para não travar o atendimento); o painel avisa quando o caixa do dia não foi aberto ou quando um caixa ficou aberto de um dia anterior. O que entrar depois do fechamento aparece como "depois do fechamento".

## Excluir pessoa / LGPD (decisões da dona, 18/11/2026)
1. **Cliente pede para ser apagado:** os dados pessoais são apagados para sempre (nome vira "Cliente removido"; telefone, nascimento e observações somem). Atendimentos, comandas e valores continuam, sem nome, para caixa, relatórios e comissões não mudarem. Só o dono faz, e fica no histórico (sem o nome).
2. **Pessoa da equipe sai e pede para ser apagada:** o acesso é apagado (e-mail e senha). O nome continua só nas comissões, vales e comprovantes, porque são registros de pagamento que o salão precisa guardar (confirmar o prazo com o contador).
- *Limite conhecido:* textos livres digitados pela equipe (como motivo de cancelamento) não são varridos; a orientação na tela é não escrever dados pessoais neles.

## Exportar dados de clientes (decisão da dona, 18/11/2026)
- A dona pediu as duas exportações:
  1. **Os dados de um cliente**, para entregar quando ele pedir (LGPD).
  2. **A lista completa de clientes**, para o salão guardar uma cópia ou levar os dados para outro sistema.
- **Quem pode:** só o dono. É o mesmo padrão de "Apagar dados pessoais".
- **Arquivo de um cliente:** ficha, respostas sobre WhatsApp, horários marcados, serviços e produtos das comandas, pagamentos.
  - Comissões, taxas do cartão e quem lançou ficam de fora, porque são dados internos do salão.
- **Lista completa:** nome, telefone, nascimento, observações, situação, WhatsApp, última visita e data de cadastro.
  - As quatro primeiras colunas têm os mesmos nomes da importação, então a planilha volta pelo importador.
  - Clientes com dados apagados não entram.
- Cada exportação fica no histórico: quem baixou, quando e de qual cliente, sem nenhum dado pessoal.

## Dupla verificação (decisão da dona, 18/11/2026)
- **Opcional, para todos:** cada pessoa liga em Minha senha > Dupla verificação.
  - O painel do dono mostra um aviso recomendando ligar.
  - Pode virar obrigatória para o dono mais adiante.
- **Como funciona:** senha + código de 6 números de um aplicativo no celular (Google Authenticator, Microsoft Authenticator ou outro). Não depende de SMS nem de e-mail.
- **Perdeu o celular:** o suporte desliga depois de confirmar que é mesmo a pessoa, usando `scripts/desligar-dupla-verificacao.mjs`. Não há códigos de recuperação por enquanto.

## Nome e domínio (decisão da dona, 01/12/2026)
- **Nome do sistema:** KBLO360, com a assinatura "Gestão Inteligente". A identidade visual é da dona: azul cobalto #2563EB, verde esmeralda #10B981, ciano #06B6D4, ardósia #0F172A e fundo #F8F9FA.
- **Domínio:** kblo360.com.br, já registrado pela dona.
- **Marca no INPI:** o pedido será feito depois da abertura da empresa, por causa do desconto.
  - Antes disso, vale consultar um agente de propriedade industrial. Existe "KBLO" registrado e em vigor na classe 03 (cosméticos e produtos para cabelo), e o pedido de "+KBLO" foi negado na classe 05.
  - Classes a pedir: 42 (software na internet) e 9 (programa de computador).

## "Lançar no dia" (decisões da dona, 04/12/2026)
- **Ao receber ou fechar uma comanda**, aparece o campo "Lançar no dia".
  - Ele vem com o dia do atendimento, ou seja, o dia em que a comanda foi aberta.
  - A pessoa pode trocar.
- **Esse dia vale para:**
  - o relatório;
  - o caixa, inclusive o dinheiro em espécie;
  - as comissões.
- **Caixa já fechado:** se o caixa do dia escolhido já foi fechado, a tela avisa que a conferência daquele dia vai mudar.
- **Fica anotado:**
  - o Registro de atividades mostra "(lançado em dd/mm)";
  - a hora real do registro continua guardada.
- **Limite:** até 31 dias para trás; nunca no futuro.
- **Reabrir a comanda** apaga o dia de lançamento; ao fechar de novo, vale o novo dia escolhido.
- **Comissões:**
  - a comissão de uma comanda lançada em dia passado conta naquele dia;
  - os estornos de uma reabertura contam no dia em que a reabertura acontece.

## Uma comanda por cliente no dia (decisão da dona, 04/12/2026)
- **Automático:** quando a cliente tem mais de um agendamento no mesmo dia (ex.: cabelo e manicure marcados separados), os serviços entram na mesma comanda aberta, sem perguntar. Vale para o botão "Abrir comanda", para o "Concluído" na agenda e para "Nova comanda".
- **Não junta:** comanda já fechada (o atendimento seguinte abre outra) e atendimentos de outro dia.
- **Comandas que já estavam separadas** (abertas antes desta regra): na comanda aparece o aviso "tem outra comanda aberta" com o botão "Juntar nesta comanda" (só dono e recepção). Itens, pagamentos e desconto passam para ela; a outra fica cancelada com o motivo "Juntada com outra comanda". Fica no Registro de atividades.

## Tela da comanda (pedido da dona, 04/12/2026)
- **Cor:** comanda fechada fica verde forte (cabeçalho verde com "Comanda fechada" e o valor pago; na lista, linha verde com o selo "Fechada"). Aberta tem faixa azul; cancelada fica cinza.
- **Sem rolar no computador:** duas colunas, com os itens à esquerda e o receber, os pagamentos e as comissões à direita. No celular continua uma coluna só (a tela é estreita).

## Aviso de cliente no mesmo horário (pedido da dona, 07/12/2026)
- Ao marcar, se o profissional já tem outra cliente naquele horário, aparece a janela "Já existe cliente neste horário", com o nome da cliente e o horário dela, e a pergunta "Deseja marcar mesmo assim?". "Sim, marcar mesmo assim" finaliza; "Não, voltar" deixa mudar o horário.
- A mesma janela mostra os outros avisos (bloqueio, fora do expediente, horário que já passou).
- Clientes ao mesmo tempo com profissionais diferentes é normal e não gera aviso.

## Caixinha (decisões da dona, 07/12/2026; ajustada no mesmo dia)
- **Sequência até fechar:** itens → caixinha → receber. A caixinha é lançada antes de receber, só com "para quem" (profissional ou assistente) e "quanto". Não pergunta forma de pagamento: isso fica no "Receber pagamento".
- **Entra no total da comanda:** a cliente paga tudo junto (serviços + caixinha). Só dá para lançar ou remover com a comanda aberta.
- **Taxa do cartão sobre a caixinha:** o dono escolhe em Configurações > Comissões. Padrão: o salão paga (a pessoa recebe a caixinha inteira). Opção: descontar da caixinha a parte da taxa, proporcional ao que foi pago no cartão naquela comanda.
- **Repasse:** o dono escolhe em Configurações > Comissões. Padrão: junto com a comissão (aparece no extrato como "Caixinha"). Opção: pelo caixa, em dinheiro, no dia da comanda.
- A regra é gravada quando a comanda fecha. Reabrir a comanda desfaz o lançamento da caixinha; ao fechar de novo, ela é lançada outra vez.
- **Relatório:** não é venda do salão (fica fora das vendas por profissional e por serviço). O dinheiro entra junto com os pagamentos; no resultado ela sai quando é repassada (em "Comissões pagas" ou "Caixinhas pagas pelo caixa"). Há um quadro "Caixinhas" à parte.
- Remover: só dono e recepção, com motivo, com a comanda aberta e antes de a cliente pagar contando com ela.

## Receber em um botão só (pedido da dona, 07/12/2026)
- Na comanda, o "Receber" fica fechado num botão "Receber pagamento"; ao tocar, aparecem as formas de pagamento. Os itens ocupam duas partes da largura e o pagamento uma.

## Agenda: barra do dia e cor do concluído (07/12/2026)
- Botões (Novo horário, Bloqueios, calendário, Hoje) ficam à esquerda; o dia por extenso com as setas fica à direita.
- Horário concluído, ou com a comanda já fechada, aparece em azul (tom suave do azul do logo, com faixa no azul do logo), para destacar do resto.

## Trocar serviço na comanda (pedido da dona, 07/12/2026)
- Na comanda, cada serviço tem "Trocar serviço" (ex.: marcou Secagem e fez Escova). O item passa a ter o serviço novo, com o preço do cadastro e sem o desconto antigo.
- Se o serviço veio da agenda, o horário na agenda também muda para o serviço novo (mesmo horário e profissional).
- Só com a comanda aberta; dono, recepção ou a profissional do próprio item. Fica no registro de atividades.
- Agenda: o horário inteiro fica azul quando a comanda dele foi fechada, mesmo que algum serviço tenha sido trocado ou excluído na comanda.

## Ficha da cliente (pedido e decisões da dona, 08/12/2026)
- Na agenda, ao abrir o horário, o botão "Ficha da cliente" leva à ficha (não aparece para assistentes).
- **Histórico de atendimentos:** comandas da cliente com data, situação, serviços/produtos, profissional e valor. Todos que veem a ficha veem os valores.
- **Anotações** (cor, fórmula, procedimentos): só o dono e os profissionais veem e escrevem. O dono edita e apaga qualquer anotação; o profissional edita e apaga as próprias. O texto não vai para o registro de atividades (LGPD).
- **Crédito / débito:** só controle. Mostra o saldo (crédito ou em aberto) e de onde vem cada valor. Não entra na comanda, no caixa nem nos relatórios. Comandas de dias anteriores ainda abertas com valor faltando aparecem sozinhas como débito. Lançar e remover (com motivo): dono e recepção.
- Pedido de exclusão (LGPD) apaga as anotações e o texto dos lançamentos; a exportação inclui os dois.
- **Observações e anotações são uma coisa só** (pedido e decisão da dona, 08/12/2026): o campo "Observações" saiu do cadastro. O que já existia virou anotação (aparece como "Do cadastro"), e o que vier de planilha importada também vira anotação. Só o dono e os profissionais veem (a recepção deixou de ver as observações). A lista de clientes exportada leva as anotações.

## Excluir horário na agenda (pedido da dona, 08/12/2026)
- No horário, o botão "Excluir horário" fica visível logo abaixo da situação. Por dentro é o cancelamento: o horário sai da agenda e fica livre, mas o registro fica guardado no histórico.
- Não precisa perguntar o motivo (pedido da dona, 08/12/2026): com "Perguntar o motivo ao excluir um horário" desligado em Configurações, é só confirmar. A opção continua existindo para quem quiser o motivo.

## Lembretes de retorno na ficha (pedido e decisões da dona, 08/12/2026)
- Adiantado do doc 07 (Fase 1, sem custo): na ficha, aba "Lembretes". Quem cria escolhe 1, 2, 3, 4 ou 6 semanas, 1, 2, 3 ou 6 meses, ou uma data personalizada (até 2 anos). Nota opcional (ex.: retoque de raiz).
- O sistema avisa **no dia escolhido**, na tela Início, e continua avisando até alguém tocar "Já avisei".
- **Quem vê:** o profissional que criou vê os dele; o dono e a recepção veem todos. Assistentes não.
- **WhatsApp:** quem vê o lembrete tem o botão para chamar a cliente, inclusive o profissional (decisão da dona: exceção à regra de o profissional não ver o telefone, só para essa cliente). Se a cliente disse que não aceita mensagens, o botão não aparece.
- **Vários lembretes por cliente**, sem limite. Apagar: o dono apaga qualquer um; os outros, só os que criaram.
- O registro de atividades guarda a data e a cliente, sem a nota. Pedido de exclusão (LGPD) apaga os lembretes; o arquivo da cliente inclui os lembretes.
- A ficha passou a ser organizada em abas: Anotações, Lembretes, Crédito / débito e Histórico.

## Aniversariantes do dia na tela Início (pedido da dona, 08/12/2026)
- Na tela Início, o dono e a recepção veem as clientes que fazem aniversário hoje, com o botão "Enviar parabéns" (abre o WhatsApp com uma mensagem pronta, que dá para mudar antes de enviar).
- Profissionais não veem esse quadro (não veem telefone). Sem botão se a cliente não aceita mensagens; sem telefone ou com telefone fixo, aparece o aviso e o link para a ficha.
- Envio manual (Fase 1 do doc 07, sem custo). O envio automático continua para depois.

## Relatórios: plano novo e "Clientes que sumiram" (pedido e decisões da dona, 08/12/2026)
- Plano em três partes, uma de cada vez: (1) Clientes que sumiram; (2) Painel do negócio com gráficos (faturamento mês a mês em 12 meses, comparação com o mês anterior, ticket médio, clientes atendidas/novas/que voltaram, dias e horários mais fortes, faltas e cancelamentos, gráficos por profissional e forma de pagamento); (3) Pontos fortes e fracos em frases automáticas.
- Faturamento dos relatórios novos conta pela **data do atendimento** (decisão da dona). O "Resultado" atual continua pelo dinheiro que entrou.
- **Clientes que sumiram:** quem não vem há 30, 60, 90 ou 180 dias (comandas fechadas, pelo dia do atendimento), sem horário marcado no futuro. Mostra última visita, número de visitas, profissional que atendeu e botão do WhatsApp com mensagem pronta (sem botão se a cliente não aceita mensagens).
- Quem vê: dono e recepção; profissionais só se o dono ligar a chave em Configurações (começa desligada), e só as clientes que eles atenderam. O gasto médio aparece só para o dono.
- Acesso: em Relatórios (dono) e na tela Clientes.

## Painel do negócio (parte 2 dos relatórios, 08/12/2026)
- Em Relatórios › Painel do negócio (só o dono), mês a mês, com as setas para mudar de mês.
- Números do mês com comparação ao mês anterior (seta e texto, não só cor): faturamento, atendimentos, ticket médio (faturamento ÷ atendimentos) e clientes atendidas (novas e que voltaram). No mês corrente aparece o aviso de que a comparação é com o mês anterior inteiro.
- Gráficos: faturamento dos últimos 12 meses; faturamento por dia da semana (com o dia mais forte); horários mais procurados na agenda; faltas e cancelamentos (%); faturamento por profissional; recebido por forma de pagamento. Cada gráfico tem "Ver em tabela".
- Tabela de serviços e produtos mais vendidos com a variação em relação ao mês anterior e os itens que deixaram de vender.
- Faturamento = soma dos itens das comandas fechadas, pela data do atendimento. "Recebido por forma de pagamento" conta pelo dia em que o dinheiro entrou.
- Parte 3 (feita em 08/12/2026): ver "Pontos fortes e de atenção".

## Pontos fortes e de atenção (parte 3 dos relatórios, 08/12/2026)
- No Painel do negócio, logo abaixo dos números do mês, duas listas: "Pontos fortes" e "Pontos de atenção" (com uma dica prática quando faz sentido).
- Lógica num módulo puro com testes (`src/lib/pontos-negocio.ts`). Cada regra só fala com movimento suficiente; com pouco movimento aparece "Ainda há pouco movimento".
- Regras: faturamento ±10% vs mês anterior; três meses seguidos subindo/caindo; ticket médio ±10%; clientes novas (≥30% ou nenhuma); clientes que voltam (≥70%); clientes que sumiram há 60 dias (≥5, só no mês atual e no anterior); dia mais forte e mais fraco; faltas (≥10% atenção, ≤3% forte) e cancelamentos (≥15%); uma pessoa com ≥60% do faturamento; serviço que mais cresceu (≥20%) e mais caiu (≤−30%, com base mínima de R$ 100,00); serviço campeão; horário de pico.
- Mês em andamento: não compara totais com o mês anterior inteiro (só proporções, como ticket médio e faltas).

## Permuta e Dívida no pagamento da comanda (pedido e decisões da dona, 08/12/2026)
- Duas formas novas em "Receber pagamento": **Permuta** e **Dívida**.
- **Permuta** (troca de serviço, sem entrar dinheiro): fecha a comanda, mas fica fora do caixa e do "Entrou" dos relatórios; aparece numa linha à parte ("Permuta e dívida"). **Não gera comissão** (a parte paga em permuta sai da base da comissão).
- **Dívida** (a cliente fica devendo): só com cliente na comanda. Fecha a comanda e vai sozinha para a ficha da cliente (aba Crédito / débito). Fica fora do caixa e do "Entrou" até a cliente pagar.
- Comissão da parte em dívida: **só quando a cliente pagar** (decisão da dona). Ao fechar, a comissão sai só da parte paga; cada pagamento da dívida libera a comissão daquela parte, no dia em que a cliente pagou (com a taxa do cartão, se o salão desconta a taxa).
- A cliente paga a dívida pelo botão **"Receber pagamento da dívida"** na ficha (dono e recepção), escolhendo a forma (dinheiro com troco, Pix, cartão). O valor entra no caixa de hoje e abate primeiro a dívida mais antiga. Dá para pagar em partes.
- Recebimento lançado errado: "Desfazer" na ficha (dono e recepção, com motivo). A dívida volta, o valor sai do caixa daquele dia e a comissão liberada é desfeita (estorno; se já foi paga ao profissional, vira ajuste no próximo pagamento).
- Comanda com dívida já paga em parte não pode ser reaberta (primeiro desfazer o recebimento).
- No Painel do negócio, o faturamento continua pelos atendimentos; o gráfico "Recebido por forma de pagamento" mostra só o que entrou de dinheiro, com permuta e dívida numa linha abaixo.

## Previsão da agenda no Painel do negócio (pedido e decisões da dona, 08/12/2026)
- No Painel do negócio (mês atual), a seção "Previsão da agenda" mostra o valor dos horários já marcados para os **próximos 30 dias**, pelo preço de cada serviço no dia em que foi marcado.
- Mostra: até o fim do mês atual (e o pedaço do mês seguinte, se houver), os próximos 7 dias (gráfico por dia) e por semana (segunda a domingo), com o total dos 30 dias.
- Não conta horários cancelados, faltas nem já concluídos; só de agora em diante. É uma previsão: o valor só vira faturamento quando a comanda fecha. Só o dono vê.

## Agendamentos que se repetem (pedido e decisões da dona, 08/12/2026)
- Na tela "Marcar horário", campo **Repetir**: Não repetir, Toda semana, A cada 15 dias, Todo mês (**a cada 4 semanas**, mantendo o dia da semana).
- A pessoa escolhe a **data final** ("Até"), no máximo **6 meses** depois do primeiro horário. Depois é só marcar de novo com Repetir.
- Antes de marcar, a tela confere cada data: as livres entram; as que têm outra cliente, bloqueio, folga ou ficam fora do expediente aparecem com o aviso e a pessoa marca "marcar mesmo assim" só nas que quiser.
- Cada data vira um horário comum na agenda (mesmas regras de sempre), com os mesmos serviços, profissionais, horário e preço do dia da marcação, ligados por uma "série". O horário mostra "Repete toda semana" (ou o intervalo escolhido).
- Ao **excluir** um horário da série: "Só este" ou "Este e os próximos". "Os próximos" são só os que ainda estão marcados ou confirmados dali em diante; os já atendidos, faltas e os anteriores não mudam.

## Registro de atividades na tela Início: só o essencial (pedido da dona, 10/12/2026)
- A lista mostra só: alterações, fechamento, cancelamento e **reabertura de comanda** (desconto, troca, mudança de valor ou exclusão de item, assistente) e o que mexe com dinheiro: pagamentos, caixa (abrir/fechar, sangria/reforço), caixinhas, despesas, vales, comissões (regras e pagamentos), taxas de cartão, crédito/débito na ficha da cliente, mudança de **preço/custo** de serviço e produto e configurações do salão.
- Não mostra: agendamentos e bloqueios, cadastro de clientes, abrir comanda, lançar serviço/produto normalmente e o cálculo automático de comissão.
- O banco continua guardando **tudo** na auditoria (regra do projeto); só a lista da tela foi filtrada.

## Comanda já traz todos os serviços da cliente no dia (problema relatado pela dona, 10/12/2026)
- Cliente com horários separados no mesmo dia (ex.: cabelo com uma profissional e unha com outra): ao abrir a comanda por **qualquer** um dos horários, os outros horários dela naquele dia entram juntos na mesma comanda.
- Antes, só entrava o serviço do horário clicado; o outro só aparecia quando alguém abria pelo outro horário.
- Vale quando quem abre é o dono ou a recepção (o profissional continua mexendo só no que é dele; quando o dono ou a recepção abrem a comanda, o resto do dia entra). Horários cancelados ou com falta não entram; serviço excluído da comanda não volta sozinho.

### Atualização (11/12/2026): só correções
- A dona pediu uma lista ainda mais curta. Agora aparece só: **reabertura** e **cancelamento** de comanda, desconto na comanda, serviço **cancelado (excluído), trocado** ou com valor alterado, **pagamento excluído**, **reabertura de caixa** e mudanças de comissão, taxas de cartão, configurações e preço/custo.
- Saíram: fechar comanda, pagamentos normais, abrir/fechar caixa, entradas e saídas do caixa, despesas, vales, caixinhas e crédito/débito.

## Comanda fechada volta para a agenda (pedido da dona, 11/12/2026)
- Ao fechar a comanda (último pagamento ou "Fechar comanda"), o sistema volta para a agenda do dia do atendimento com o aviso verde "Comanda fechada" e o troco, se houver.

## Histórico de atendimentos do sistema anterior (pedido e decisões da dona, 11/12/2026)
- Em **Importar planilha → Histórico de atendimentos** (só o dono), dá para trazer os atendimentos antigos de outro sistema. Uma linha por serviço: Data, Cliente e Serviço (obrigatórios); Telefone, Profissional e Valor (opcionais). Até 20.000 linhas por planilha, gravadas em partes de 1.000.
- **Só para consulta:** aparece na ficha da cliente (aba Histórico → "Histórico do sistema anterior"). Não entra no caixa, nas comissões, nos relatórios nem no Painel do negócio.
- **Achar a cliente:** primeiro pelo telefone; sem telefone (ou telefone não cadastrado), pelo nome igual, sem diferença de maiúsculas e acentos. Quem não existir é **cadastrada sozinha** só com nome e telefone.
- **Quem vê:** as mesmas pessoas que já veem o histórico na ficha (dono, recepção e profissionais).
- **Clientes que sumiram:** a última visita do sistema anterior conta (data, número de visitas, média gasta e quem atendeu). No filtro por profissional, vale o nome do profissional escrito na planilha.
- Importar a mesma planilha de novo não duplica. Logo depois de importar dá para **desfazer** a importação (as clientes cadastradas nela continuam).
- LGPD: o histórico antigo vai junto no "Baixar dados da cliente" e é apagado em "Apagar dados da cliente".
- Funcionalidade nova fora do escopo inicial: a dona foi avisada e decidiu fazer.

## Agendamento online: encaixe continua na agenda da equipe (decisão da dona, 11/12/2026)
- A especificação completa e o andamento estão em `docs/agendamento-online.md` (seção 14).
- O pedido feito pelo link nunca grava em cima de horário ocupado, nem com duas clientes ao mesmo tempo (trava no banco). A equipe continua podendo fazer encaixe.
- O agendamento online foi adiantado da lista "logo depois do MVP" a pedido da dona.

## Preço e duração próprios da profissional valem em todo lugar (decisão da dona, 12/12/2026)
- Se a profissional tem preço ou duração próprios para um serviço, eles valem no link de agendamento, na agenda da equipe e na comanda. Sem valor próprio, vale o do cadastro do serviço.
- Itens já lançados guardam o valor da hora e não mudam depois.

## Link de agendamento: endereço antigo vale 90 dias (12/12/2026)
- Se o salão trocar o endereço do link, o antigo continua levando ao salão por 90 dias e fica reservado para ele nesse tempo. Pode ser mudado se a dona preferir outro prazo.

## Código de confirmação do agendamento online: WhatsApp oficial, direto com a Meta (12/12/2026)
- A dona escolheu a API oficial do WhatsApp contratada direto com a Meta, a opção mais barata (cerca de R$ 0,035 por código no Brasil, sem mensalidade). Não usar serviços não oficiais (vão contra as regras do WhatsApp e o número pode ser bloqueado).
- A conta na Meta, o número e o cartão são da dona; as chaves ficam só nas variáveis de ambiente.

## Mensagens de WhatsApp: cada salão escolhe e paga (12/12/2026; substitui a ideia de o KBLO360 custear)
- O KBLO360 não paga mensagens (a dona achou inviável custear para todos os salões).
- Cada salão escolhe: botão que abre o WhatsApp do próprio salão com a mensagem pronta (grátis, manual), ou contrata a API oficial da Meta por conta própria e liga o envio automático no sistema.
- O sistema deixa os dois caminhos prontos e com passo a passo simples. Chaves da Meta de cada salão: só no servidor, nunca mostradas de volta.

## Agendamento online sem código obrigatório; cada salão escolhe como o pedido entra (12/12/2026)
- A cliente confirma com nome e celular, sem código (o código pelo WhatsApp só existe para quem contratar a Meta).
- Cada salão escolhe: pedido entra direto como agendado (padrão) ou aguardando confirmação do salão.
- A cliente recebe na tela um link pessoal para ver, desmarcar e remarcar. Proteções: verificação contra robôs, limites por celular e aparelho, e o salão pode cancelar pedido suspeito.

## Serviços e categorias (13/12/2026)
- **Excluir categoria:** só o dono e só categoria sem nenhum serviço (ativo ou desativado). Antes, a tela pede confirmação. A exclusão vai para o registro de atividades. Categoria com serviços continua só com "Desativar".
- **Profissional e serviço novos começam sem marcação** no agendamento online (substitui a decisão de 12/12). Ver `docs/agendamento-online.md`.
- **Organização da lista do Espaço Persona:** serviços distribuídos nas categorias; depilação separada em feminina e masculina, sem o "M"/"F" na frente (nomes que ficariam iguais ganharam "fem."/"masc."; "M Barba" virou "Barba (depilação)").
- **Nome do perfil (13/12/2026):** nas telas, o perfil de quem administra o salão aparece como **"Gestor"** (antes "Dono(a)"). Internamente o perfil continua "dono". As mensagens que vêm do banco de dados também dizem "gestor" (migração 20261213130000).
- **Quadro "Bem-vindo(a)!" na tela Início (13/12/2026):** some quando o gestor completa os 3 primeiros passos (serviços, quem atende e acesso a alguém da equipe); volta se algum deixar de estar feito.
- **Foto dos profissionais (13/12/2026):** o gestor carrega em Profissionais → (nome) → Foto (o aparelho diminui a foto para 400 px antes de enviar). Aparece na agenda ao lado do nome. Fica num local **privado**: só a equipe do salão vê, por endereço temporário; não aparece no link público. Sem foto, continuam as iniciais.
- **Atalho do link de agendamento na tela Início (13/12/2026):** no alto, para gestor e recepção, com "Copiar link" e "Abrir" (o gestor também vê "Configurar"). Sem link criado ou com o link desligado, o gestor vê um convite para criar ou ligar; a recepção não vê nada.
- **"Lançar no dia" sugere o dia do horário (17/12/2026):** comanda que veio da agenda sugere o dia do horário marcado (antes sugeria o dia em que a comanda foi aberta, e quem lança atendimentos de dias anteriores abre a comanda hoje). Comanda avulsa continua sugerindo o dia em que foi aberta. Na lista "Fechadas hoje", a comanda lançada em outro dia mostra "lançada em dd/mm".
- **Crédito da cliente com o valor a mais (decisão da dona, 17/12/2026, "opção A"):** ao receber, se a cliente paga mais do que falta (ou deixa o troco no dinheiro), aparece "Deixar R$ X de crédito para a cliente". O valor a mais entra no caixa do dia (na forma usada) e vai para a ficha dela como crédito; não paga a comanda nem gera comissão. Na próxima visita aparece a forma **"Crédito da cliente"** (com o saldo): desconta do crédito, não entra no caixa nem no "Entrou" do relatório (o dinheiro já entrou antes) e a comissão conta normalmente. Os lançamentos automáticos da ficha só se desfazem removendo o pagamento na comanda (reabrindo, se estiver fechada); crédito já usado não pode ser removido. Caixa e relatório mostram "deixado de crédito" e "pago com crédito da cliente". Migrações 20261217100000 e 20261217110000.
- **Datas da comanda e dos pagamentos (17/12/2026):** ao fechar a comanda (pelo último pagamento ou pelo botão "Fechar comanda"), os pagamentos e as caixinhas dela passam para o mesmo dia de lançamento da comanda (recebimento de dívida pela ficha continua no dia em que a cliente pagou). "Fechar comanda" não fecha mais se ela recebeu mais do que o total. Antes, reabrir e fechar com outro dia mudava só a comanda e o dinheiro ficava no caixa do dia antigo. Migração 20261217120000.
- **Correção dos dados de dezembro (pedido da dona, 17/12/2026):** 24 comandas e 33 pagamentos vindos da agenda passaram para o dia do horário (estavam no dia em que foram fechadas); o pagamento de R$ 1.105 de 12/12 foi para 12/12; o pagamento de uma comanda de 04/12 foi corrigido de R$ 482 para R$ 434 (valor que passou na maquininha). Depois disso, em todos os dias de dezembro o que entrou no caixa bate com as comandas (05/12 tem R$ 20 de caixinha).
- **Em aberto:** o extrato de comissões usa o dia em que a comissão foi calculada (quando a comanda fechou no sistema), não o dia do atendimento. Aguardando decisão da dona.
- **Campo de horário com começo e fim (pedido da dona, 28/12/2026):** ao marcar, remarcar e bloquear horário, a hora (00 a 23) e os minutos (00 a 55, de 5 em 5) são escolhidos em duas listas que param no início e no fim. Substitui o relógio do navegador, que girava sem parar.
- **Retirar só um serviço do horário (pedido da dona, 29/12/2026):** na tela do horário, cada serviço tem "Retirar" (quando há mais de um). Os outros continuam marcados na mesma hora. Mesma permissão de "Excluir horário". Se o serviço já está na comanda, precisa sair de lá antes. O último serviço só sai com "Excluir horário". Migração 20261229090000.
- **Agenda no celular com o dia inteiro (pedido da dona, 29/12/2026):** substitui a lista só com os horários marcados. Mostra a mesma grade do computador, com um profissional por vez, de 30 em 30 minutos; em branco está livre e tocar abre a marcação naquela hora. Quem não pode marcar (assistente) só vê.
- **Topo da agenda no celular (pedido da dona, 29/12/2026):** o dia com as setas fica em cima, em uma linha; **Bloqueios**, calendário e **Hoje** ficam menores, juntos na linha de baixo. No computador nada muda.
- **Marcação só com quem faz o serviço (pedido da dona, 29/12/2026):** a agenda da equipe passa a usar a mesma marcação do link (Profissionais → nome → "Serviços que faz"). Ao escolher o serviço, a lista mostra só quem faz; se for uma pessoa só, ela entra sozinha; se forem várias, a pessoa escolhe. Vale também ao trocar o profissional em Remarcar. Serviço que ninguém marcou fica liberado para todos. A comanda não muda (continua livre).
