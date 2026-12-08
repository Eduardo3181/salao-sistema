/**
 * Lembretes de retorno (pedido da dona, 08/12/2026): data a partir de hoje em semanas ou meses.
 * Datas no formato "AAAA-MM-DD" (dia de Brasília). Mês que não tem o dia (ex.: 31/01 + 1 mês) cai no último dia do mês.
 */
export type Prazo = { quantidade: number; unidade: "semana" | "mes" };

export const PRAZOS: (Prazo & { rotulo: string })[] = [
  { quantidade: 1, unidade: "semana", rotulo: "1 semana" },
  { quantidade: 2, unidade: "semana", rotulo: "2 semanas" },
  { quantidade: 3, unidade: "semana", rotulo: "3 semanas" },
  { quantidade: 4, unidade: "semana", rotulo: "4 semanas" },
  { quantidade: 6, unidade: "semana", rotulo: "6 semanas" },
  { quantidade: 1, unidade: "mes", rotulo: "1 mês" },
  { quantidade: 2, unidade: "mes", rotulo: "2 meses" },
  { quantidade: 3, unidade: "mes", rotulo: "3 meses" },
  { quantidade: 6, unidade: "mes", rotulo: "6 meses" },
];

export function somarPrazo(hoje: string, prazo: Prazo): string {
  const [a, m, d] = hoje.split("-").map(Number);
  if (prazo.unidade === "semana") {
    const x = new Date(Date.UTC(a, m - 1, d + prazo.quantidade * 7));
    return x.toISOString().slice(0, 10);
  }
  const alvo = new Date(Date.UTC(a, m - 1 + prazo.quantidade, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimoDia));
  return alvo.toISOString().slice(0, 10);
}

/** "2026-12-08" -> "08/12/2026" */
export const dataBrasil = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
