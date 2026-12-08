/**
 * Pontos fortes e pontos de atenção do salão (pedido da dona, 08/12/2026).
 * Módulo puro: recebe os números do Painel do negócio e devolve frases simples, com uma dica quando faz sentido.
 * Regras pensadas para não "gritar" com pouco movimento: cada regra só fala quando há dados suficientes.
 */
import { formatarReais } from "./dinheiro";

export type DadosPainel = {
  mes: string; // "AAAA-MM"
  meses: { mes: string; faturamento: number; atendimentos: number; clientes: number; novas: number }[];
  anterior: { faturamento: number; atendimentos: number; clientes: number };
  dias_semana: { dia: number; faturamento: number; atendimentos: number }[];
  horas: { hora: number; atendimentos: number }[];
  agenda: { marcados: number; faltas: number; cancelados: number };
  profissionais: { nome: string; faturamento: number; atendimentos: number }[];
  servicos: { nome: string; tipo: string; quantidade: number; faturamento: number; faturamento_anterior: number }[];
  formas: { forma: string; total: number }[];
};

export type Frase = { texto: string; dica?: string };
export type Pontos = { fortes: Frase[]; atencao: Frase[] };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const DIAS_PLURAL = ["domingos", "segundas", "terças", "quartas", "quintas", "sextas", "sábados"];

/** Variação em % (arredondada); null quando não há base para comparar. */
export function variacao(atual: number, anterior: number): number | null {
  if (anterior <= 0) return null;
  return Math.round(((atual - anterior) / anterior) * 100);
}

const nomeMes = (m: string) => MESES[Number(m.slice(5, 7)) - 1];
const pct = (parte: number, todo: number) => (todo > 0 ? Math.round((parte / todo) * 100) : 0);

/**
 * @param mesEmAndamento o mês escolhido ainda não terminou (não compara totais com o mês anterior inteiro).
 * @param sumidas quantas clientes não vêm há mais de 60 dias (null = não informado).
 */
export function analisarNegocio(d: DadosPainel, opcoes: { mesEmAndamento: boolean; sumidas?: number | null }): Pontos {
  const fortes: Frase[] = [];
  const atencao: Frase[] = [];
  const n = (v: unknown) => Number(v ?? 0);
  const atual = d.meses[d.meses.length - 1] ?? { faturamento: 0, atendimentos: 0, clientes: 0, novas: 0, mes: d.mes };
  const mesAnt = d.meses.length >= 2 ? nomeMes(d.meses[d.meses.length - 2].mes) : "o mês anterior";
  const fat = n(atual.faturamento);
  const atend = n(atual.atendimentos);

  // 1) Faturamento e atendimentos (só com o mês fechado; mês em andamento não se compara com mês inteiro)
  if (!opcoes.mesEmAndamento) {
    const v = variacao(fat, n(d.anterior.faturamento));
    if (v !== null && v >= 10) fortes.push({ texto: `O faturamento cresceu ${v}% em relação a ${mesAnt}.` });
    if (v !== null && v <= -10)
      atencao.push({
        texto: `O faturamento caiu ${Math.abs(v)}% em relação a ${mesAnt}.`,
        dica: "Veja abaixo quais serviços venderam menos e quais clientes sumiram.",
      });
  }

  // 2) Tendência de 3 meses fechados seguidos
  const fechados = d.meses.slice(0, opcoes.mesEmAndamento ? -1 : undefined).map((m) => n(m.faturamento));
  const ult = fechados.slice(-3);
  if (ult.length === 3 && ult.every((x) => x > 0)) {
    if (ult[0] < ult[1] && ult[1] < ult[2]) fortes.push({ texto: "O faturamento subiu três meses seguidos." });
    if (ult[0] > ult[1] && ult[1] > ult[2]) atencao.push({ texto: "O faturamento caiu três meses seguidos.", dica: "Vale rever preços, divulgação e chamar de volta as clientes que sumiram." });
  }

  // 3) Ticket médio (comparação justa mesmo com o mês em andamento)
  if (atend >= 5 && n(d.anterior.atendimentos) >= 5) {
    const t = fat / atend;
    const tAnt = n(d.anterior.faturamento) / n(d.anterior.atendimentos);
    const v = variacao(t, tAnt);
    if (v !== null && v >= 10) fortes.push({ texto: `Cada atendimento está rendendo mais: ticket médio de ${formatarReais(Math.round(t))} (${v}% acima de ${mesAnt}).` });
    if (v !== null && v <= -10)
      atencao.push({
        texto: `Cada atendimento está rendendo menos: ticket médio de ${formatarReais(Math.round(t))} (${Math.abs(v)}% abaixo de ${mesAnt}).`,
        dica: "Oferecer um serviço a mais (hidratação, finalização) ou um produto no atendimento ajuda a subir o ticket.",
      });
  }

  // 4) Clientes novas e que voltaram
  const clientes = n(atual.clientes);
  const novas = n(atual.novas);
  if (clientes >= 5) {
    if (pct(novas, clientes) >= 30) fortes.push({ texto: `Boa entrada de clientes novas: ${novas} de ${clientes} atendidas (${pct(novas, clientes)}%).` });
    if (!opcoes.mesEmAndamento && novas === 0)
      atencao.push({ texto: "Nenhuma cliente nova neste mês.", dica: "Divulgação, indicação de clientes e redes sociais ajudam a trazer gente nova." });
    if (pct(clientes - novas, clientes) >= 70) fortes.push({ texto: `As clientes voltam: ${pct(clientes - novas, clientes)}% das atendidas já tinham vindo antes.` });
  }

  // 5) Clientes que sumiram
  if (opcoes.sumidas && opcoes.sumidas >= 5)
    atencao.push({
      texto: `${opcoes.sumidas} clientes não vêm há mais de 60 dias.`,
      dica: "Abra \"Clientes que sumiram\" e mande uma mensagem chamando de volta.",
    });

  // 6) Dias da semana: o mais forte e o mais fraco entre os dias que tiveram movimento
  const dias = d.dias_semana.filter((x) => n(x.atendimentos) > 0);
  const totalDias = dias.reduce((s, x) => s + n(x.faturamento), 0);
  if (atend >= 10 && dias.length >= 3) {
    const ordenados = [...dias].sort((a, b) => n(b.faturamento) - n(a.faturamento));
    const forte = ordenados[0];
    const fraco = ordenados[ordenados.length - 1];
    fortes.push({ texto: `${DIAS_PLURAL[forte.dia].replace(/^./, (c) => c.toUpperCase())} são o dia mais forte (${pct(n(forte.faturamento), totalDias)}% do faturamento).` });
    if (pct(n(fraco.faturamento), totalDias) < Math.round(100 / dias.length / 2))
      atencao.push({
        texto: `${DIAS_PLURAL[fraco.dia].replace(/^./, (c) => c.toUpperCase())} são o dia mais fraco (só ${pct(n(fraco.faturamento), totalDias)}% do faturamento).`,
        dica: `Uma condição especial às ${DIAS_PLURAL[fraco.dia]} pode ocupar a agenda.`,
      });
  }

  // 7) Faltas e cancelamentos
  const marcados = n(d.agenda.marcados);
  if (marcados >= 10) {
    const pf = pct(n(d.agenda.faltas), marcados);
    const pc = pct(n(d.agenda.cancelados), marcados);
    if (pf >= 10) atencao.push({ texto: `${pf}% dos horários marcados tiveram falta.`, dica: "Confirmar o horário na véspera pelo WhatsApp costuma reduzir as faltas." });
    else if (pf <= 3) fortes.push({ texto: `Poucas faltas: só ${pf}% dos horários marcados.` });
    if (pc >= 15) atencao.push({ texto: `${pc}% dos horários foram cancelados.`, dica: "Veja os motivos de cancelamento na agenda." });
  }

  // 8) Dependência de uma só pessoa
  const totalProf = d.profissionais.reduce((s, p) => s + n(p.faturamento), 0);
  if (d.profissionais.length >= 2 && totalProf > 0) {
    const top = d.profissionais[0];
    const p = pct(n(top.faturamento), totalProf);
    if (p >= 60)
      atencao.push({
        texto: `${top.nome} responde por ${p}% do faturamento.`,
        dica: "Se essa pessoa faltar ou sair, o salão sente muito. Vale divulgar os outros profissionais.",
      });
  }

  // 9) Serviços que mais cresceram e mais caíram (com base mínima de R$ 100,00 no mês anterior)
  if (!opcoes.mesEmAndamento) {
    const comBase = d.servicos.filter((s) => n(s.faturamento_anterior) >= 10000);
    const cresc = comBase.map((s) => ({ s, v: variacao(n(s.faturamento), n(s.faturamento_anterior)) ?? 0 })).sort((a, b) => b.v - a.v);
    const subiu = cresc[0];
    const caiu = cresc[cresc.length - 1];
    if (subiu && subiu.v >= 20) fortes.push({ texto: `${subiu.s.nome} cresceu ${subiu.v}% em relação a ${mesAnt}.` });
    if (caiu && caiu.v <= -30 && caiu !== subiu)
      atencao.push({
        texto: caiu.v === -100 ? `${caiu.s.nome} não vendeu neste mês (em ${mesAnt} vendeu ${formatarReais(n(caiu.s.faturamento_anterior))}).` : `${caiu.s.nome} caiu ${Math.abs(caiu.v)}% em relação a ${mesAnt}.`,
      });
  }

  // 10) Serviço campeão do mês
  const campeao = [...d.servicos].filter((s) => n(s.faturamento) > 0).sort((a, b) => n(b.faturamento) - n(a.faturamento))[0];
  if (campeao && fat > 0 && atend >= 5)
    fortes.push({ texto: `${campeao.nome} é o que mais fatura: ${formatarReais(n(campeao.faturamento))} (${pct(n(campeao.faturamento), fat)}% do mês).` });

  // 11) Horário de pico
  const maiorHora = [...d.horas].sort((a, b) => n(b.atendimentos) - n(a.atendimentos))[0];
  if (maiorHora && marcados >= 10) fortes.push({ texto: `O horário mais procurado é às ${maiorHora.hora}h.` });

  return { fortes, atencao };
}

