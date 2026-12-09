/**
 * Agendamentos que se repetem (pedido da dona, 08/12/2026). Módulo puro, sem tela e sem banco.
 * "Todo mês" = a cada 4 semanas, mantendo o dia da semana (decisão da dona).
 */
export type Repeticao = "semanal" | "quinzenal" | "mensal";

export const REPETICOES: { valor: Repeticao; rotulo: string; dias: number }[] = [
  { valor: "semanal", rotulo: "Toda semana", dias: 7 },
  { valor: "quinzenal", rotulo: "A cada 15 dias", dias: 14 },
  { valor: "mensal", rotulo: "Todo mês (a cada 4 semanas)", dias: 28 },
];

/** Limite da data final: 6 meses depois do primeiro horário (decisão da dona). */
export const LIMITE_DIAS = 183;

const paraData = (d: string) => new Date(`${d}T12:00:00Z`);
export function somarDiasData(d: string, n: number): string {
  const x = paraData(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/** Último dia que pode ser escolhido como data final. */
export const dataLimite = (inicio: string) => somarDiasData(inicio, LIMITE_DIAS);

/** Datas da repetição, do primeiro dia até a data final (inclusive), respeitando o limite de 6 meses. */
export function datasDaRepeticao(inicio: string, repeticao: Repeticao, ate: string): string[] {
  const passo = REPETICOES.find((r) => r.valor === repeticao)?.dias;
  if (!passo || !/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) return [inicio];
  const fim = ate < dataLimite(inicio) ? ate : dataLimite(inicio);
  const datas: string[] = [];
  for (let d = inicio; d <= fim; d = somarDiasData(d, passo)) datas.push(d);
  return datas.length ? datas : [inicio];
}

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const nomeDiaSemana = (d: string) => DIAS[paraData(d).getUTCDay()];
export const dataCurta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
