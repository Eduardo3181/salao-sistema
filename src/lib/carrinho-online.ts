/**
 * Carrinho da página pública de agendamento (docs/agendamento-online.md, seção 2). Funções puras, sem banco.
 * Quem decide os horários livres é o banco (link_horarios); aqui só se monta o que a cliente vê.
 */

export type ServicoLink = { id: string; nome: string; categoria: string; duracao_min: number; preco_centavos: number | null };
export type ProfissionalLink = {
  id: string;
  nome: string;
  servicos: { id: string; duracao_min: number | null; preco_centavos: number | null }[];
};
export type HorarioLivre = { prof: string; inicio: string };

/** Profissionais que fazem TODOS os serviços do carrinho (os outros não aparecem). */
export function profissionaisPara(carrinho: string[], profissionais: ProfissionalLink[]): ProfissionalLink[] {
  if (carrinho.length === 0) return [];
  return profissionais.filter((p) => carrinho.every((id) => p.servicos.some((s) => s.id === id)));
}

/**
 * Tempo e preço total do carrinho. Com profissional escolhida, valem a duração e o preço próprios dela.
 * preco = null quando o salão não mostra preço.
 */
export function totais(carrinho: string[], servicos: ServicoLink[], prof?: ProfissionalLink | null): { minutos: number; preco: number | null } {
  let minutos = 0;
  let preco: number | null = 0;
  for (const id of carrinho) {
    const s = servicos.find((x) => x.id === id);
    if (!s) continue;
    const proprio = prof?.servicos.find((x) => x.id === id);
    minutos += proprio?.duracao_min ?? s.duracao_min;
    const p = proprio?.preco_centavos ?? s.preco_centavos;
    preco = preco === null || p === null ? null : preco + p;
  }
  return { minutos, preco };
}

/**
 * "Qualquer uma disponível": um botão por horário, com a primeira profissional livre nele
 * (na ordem do salão). Com profissional escolhida, só os horários dela.
 */
export function horariosParaEscolher(lista: HorarioLivre[], ordem: string[], prof: string | null): HorarioLivre[] {
  const posicao = (id: string) => {
    const i = ordem.indexOf(id);
    return i < 0 ? ordem.length : i;
  };
  const porHora = new Map<string, HorarioLivre>();
  for (const h of lista) {
    if (prof && h.prof !== prof) continue;
    const atual = porHora.get(h.inicio);
    if (!atual || posicao(h.prof) < posicao(atual.prof)) porHora.set(h.inicio, h);
  }
  return [...porHora.values()].sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
}

/** "HH:MM" em Brasília. */
export const horaBrasilia = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/** Período do dia para separar os botões (manhã até 12h, tarde até 18h, noite depois). */
export function periodoDoDia(iso: string): "Manhã" | "Tarde" | "Noite" {
  const h = Number(horaBrasilia(iso).slice(0, 2));
  return h < 12 ? "Manhã" : h < 18 ? "Tarde" : "Noite";
}
