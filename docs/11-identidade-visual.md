# Identidade visual KBLO360

Resumo do manual de identidade criado pela dona (12/2026). A identidade é própria, sem cópia de outro sistema (regra 9 do CLAUDE.md).

## Marca
- **Nome:** KBLO360. **Assinatura:** Gestão Inteligente.
- **Slogan principal:** "KBLO: Gestão inteligente para quem vive de beleza."
- **Ícone:** "K" em que a perna de cima é uma curva, a mecha de cabelo e o gráfico subindo. No sistema, o "K" fica branco sobre um quadrado azul de cantos arredondados (`src/components/marca.tsx`).
- **Ponto verde** ao lado do nome: "online", confirmado, caixa positivo.

## Cores (todas existem na paleta padrão do Tailwind)
| Cor | Código | Classe | Onde usar |
|---|---|---|---|
| Azul cobalto | #2563EB | `blue-600` | Botões principais, links, item ativo do menu, ícone |
| Verde esmeralda | #10B981 | `emerald-500` | Confirmado, lucro, ponto da marca, mensagens de sucesso |
| Ciano | #06B6D4 | `cyan-500` | Agendado (agenda), detalhes |
| Ardósia | #0F172A | `slate-900` | Textos principais e nome da marca |
| Branco gelo | #F8F9FA | `slate-50` | Fundo das telas |

- **Regra 80/20:** 80% da tela em tons neutros (branco e ardósia clara), 20% em azul e verde, só em ações, alertas e números importantes.
- **Agenda:**
  - agendado: ciano;
  - confirmado: verde;
  - cliente chegou (em atendimento): azul;
  - concluído: cinza;
  - faltou: vermelho.

## Fonte
- **Sistema:** Inter, com números alinhados (tabular) para horários e valores.
- **Divulgação e títulos de marketing:** Plus Jakarta Sans ou Space Grotesk. Fora do sistema, por enquanto.

## Ícone do aplicativo
- Gerado por `scripts/gerar-icones.mjs` a partir do desenho do "K":
  - `src/app/icon.svg`: aba do navegador;
  - `src/app/apple-icon.png`: iPhone;
  - `public/icones/`: Android e computador.
- Dados de instalação (PWA): `src/app/manifest.ts`.
- **Quando houver o arquivo original do logo** (SVG), trocar o desenho em `marca.tsx` e no script, e rodar o script de novo.
