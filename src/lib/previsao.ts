/**
 * Previsão da agenda (pedido da dona, 08/12/2026): agrupa o valor dos horários marcados nos próximos 30 dias
 * por dia, por semana (segunda a domingo) e por mês. Módulo puro, sem tela e sem banco.
 */
export type DiaPrevisao = { dia: string; valor: number; servicos: number; clientes: number };

export type Previsao = {
  porDia: (DiaPrevisao & { rotulo: string })[]; // os próximos 7 dias (com zeros)
  porSemana: { rotulo: string; de: string; ate: string; valor: number; servicos: number }[];
  porMes: { rotulo: string; valor: number; servicos: number }[]; // mês atual (até o fim) e o seguinte (até o 30º dia)
  total: number;
  totalServicos: number;
};

const NOMES_DIA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const paraData = (d: string) => new Date(`${d}T12:00:00Z`);
const paraTexto = (d: Date) => d.toISOString().slice(0, 10);
export const somarDias = (d: string, n: number) => {
  const x = paraData(d);
  x.setUTCDate(x.getUTCDate() + n);
  return paraTexto(x);
};
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function agruparPrevisao(dias: DiaPrevisao[], hoje: string, quantosDias = 30): Previsao {
  const fim = somarDias(hoje, quantosDias - 1);
  const validos = dias.filter((d) => d.dia >= hoje && d.dia <= fim);
  const porData = new Map(validos.map((d) => [d.dia, d]));

  const porDia = Array.from({ length: 7 }, (_, i) => {
    const dia = somarDias(hoje, i);
    const d = porData.get(dia);
    const nome = i === 0 ? "Hoje" : i === 1 ? "Amanhã" : `${NOMES_DIA[paraData(dia).getUTCDay()]} ${ddmm(dia)}`;
    return { dia, rotulo: nome, valor: d?.valor ?? 0, servicos: d?.servicos ?? 0, clientes: d?.clientes ?? 0 };
  });

  // Semanas de segunda a domingo; a primeira começa hoje e a última termina no 30º dia.
  const porSemana: Previsao["porSemana"] = [];
  let ini = hoje;
  let n = 0;
  while (ini <= fim) {
    const dow = paraData(ini).getUTCDay(); // 0 = domingo
    const domingo = somarDias(ini, (7 - dow) % 7);
    const ate = domingo < fim ? domingo : fim;
    const doPeriodo = validos.filter((d) => d.dia >= ini && d.dia <= ate);
    porSemana.push({
      rotulo: n === 0 ? "Esta semana" : n === 1 ? "Próxima semana" : "Semana",
      de: ini,
      ate,
      valor: doPeriodo.reduce((s, d) => s + d.valor, 0),
      servicos: doPeriodo.reduce((s, d) => s + d.servicos, 0),
    });
    ini = somarDias(ate, 1);
    n++;
  }

  const porMes: Previsao["porMes"] = [];
  for (const d of validos) {
    const chave = d.dia.slice(0, 7);
    const nome = NOMES_MES[Number(chave.slice(5, 7)) - 1];
    const rotulo = chave === hoje.slice(0, 7) ? `Até o fim de ${nome}` : `${nome[0].toUpperCase()}${nome.slice(1)} (até ${ddmm(fim)})`;
    const m = porMes.find((x) => x.rotulo === rotulo);
    if (m) {
      m.valor += d.valor;
      m.servicos += d.servicos;
    } else porMes.push({ rotulo, valor: d.valor, servicos: d.servicos });
  }
  if (!porMes.some((m) => m.rotulo.startsWith("Até o fim"))) porMes.unshift({ rotulo: `Até o fim de ${NOMES_MES[Number(hoje.slice(5, 7)) - 1]}`, valor: 0, servicos: 0 });

  return {
    porDia,
    porSemana,
    porMes,
    total: validos.reduce((s, d) => s + d.valor, 0),
    totalServicos: validos.reduce((s, d) => s + d.servicos, 0),
  };
}
