import { describe, expect, it } from "vitest";
import { analisarNegocio, variacao, type DadosPainel } from "@/lib/pontos-negocio";

const vazio = (m: string) => ({ mes: m, faturamento: 0, atendimentos: 0, clientes: 0, novas: 0 });
function base(): DadosPainel {
  return {
    mes: "2026-06",
    meses: [...["2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03"].map(vazio),
      { mes: "2026-04", faturamento: 300000, atendimentos: 30, clientes: 20, novas: 4 },
      { mes: "2026-05", faturamento: 200000, atendimentos: 20, clientes: 15, novas: 3 },
      { mes: "2026-06", faturamento: 100000, atendimentos: 20, clientes: 10, novas: 0 }],
    anterior: { faturamento: 200000, atendimentos: 20, clientes: 15 },
    dias_semana: [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, faturamento: dia === 6 ? 50000 : dia === 2 ? 2000 : dia === 0 || dia === 1 ? 0 : 16000, atendimentos: dia <= 1 ? 0 : 4 })),
    horas: [{ hora: 10, atendimentos: 8 }, { hora: 15, atendimentos: 4 }],
    agenda: { marcados: 20, faltas: 3, cancelados: 4 },
    profissionais: [{ nome: "Ana", faturamento: 70000, atendimentos: 14 }, { nome: "Bia", faturamento: 30000, atendimentos: 6 }],
    servicos: [
      { nome: "Coloração", tipo: "servico", quantidade: 2, faturamento: 50000, faturamento_anterior: 150000 },
      { nome: "Escova", tipo: "servico", quantidade: 10, faturamento: 50000, faturamento_anterior: 30000 },
    ],
    formas: [],
  };
}

describe("Pontos fortes e de atenção", () => {
  it("variação em %", () => {
    expect(variacao(120, 100)).toBe(20);
    expect(variacao(50, 100)).toBe(-50);
    expect(variacao(10, 0)).toBeNull();
  });

  it("mês fechado em queda: aponta queda, tendência, ticket, clientes, faltas, dependência e serviços", () => {
    const p = analisarNegocio(base(), { mesEmAndamento: false, sumidas: 12 });
    const atencao = p.atencao.map((f) => f.texto).join(" | ");
    expect(atencao).toContain("O faturamento caiu 50% em relação a maio.");
    expect(atencao).toContain("O faturamento caiu três meses seguidos.");
    expect(atencao).toContain("ticket médio de R$");
    expect(atencao).toContain("Nenhuma cliente nova neste mês.");
    expect(atencao).toContain("12 clientes não vêm há mais de 60 dias.");
    expect(atencao).toContain("Terças são o dia mais fraco");
    expect(atencao).toContain("15% dos horários marcados tiveram falta.");
    expect(atencao).toContain("20% dos horários foram cancelados.");
    expect(atencao).toContain("Ana responde por 70% do faturamento.");
    expect(atencao).toContain("Coloração caiu 67% em relação a maio.");
    const fortes = p.fortes.map((f) => f.texto).join(" | ");
    expect(fortes).toContain("Escova cresceu 67% em relação a maio.");
    expect(fortes).toContain("Sábados são o dia mais forte");
    expect(fortes).toContain("O horário mais procurado é às 10h.");
    expect(fortes).toContain("As clientes voltam: 100%");
    expect(p.atencao.find((f) => f.texto.includes("faltas") || f.texto.includes("falta"))?.dica).toContain("véspera");
  });

  it("mês em andamento: não compara totais com o mês anterior inteiro", () => {
    const p = analisarNegocio(base(), { mesEmAndamento: true });
    const textos = [...p.fortes, ...p.atencao].map((f) => f.texto).join(" | ");
    expect(textos).not.toContain("O faturamento caiu 50%");
    expect(textos).not.toContain("Nenhuma cliente nova");
    expect(textos).not.toContain("Coloração caiu");
    // tendência usa só meses fechados (abr > mai: só 2 meses com valor -> não fala)
    expect(textos).not.toContain("três meses seguidos");
  });

  it("com pouco movimento, fica em silêncio", () => {
    const d = base();
    d.meses[11] = { mes: "2026-06", faturamento: 5000, atendimentos: 1, clientes: 1, novas: 1 };
    d.agenda = { marcados: 2, faltas: 1, cancelados: 1 };
    d.profissionais = [{ nome: "Ana", faturamento: 5000, atendimentos: 1 }];
    d.servicos = [];
    d.dias_semana = d.dias_semana.map((x) => ({ ...x, faturamento: 0, atendimentos: 0 }));
    d.horas = [];
    const p = analisarNegocio(d, { mesEmAndamento: true, sumidas: 2 });
    expect(p).toEqual({ fortes: [], atencao: [] });
  });

  it("crescimento vira ponto forte", () => {
    const d = base();
    d.meses[11] = { mes: "2026-06", faturamento: 260000, atendimentos: 22, clientes: 15, novas: 6 };
    const p = analisarNegocio(d, { mesEmAndamento: false });
    const fortes = p.fortes.map((f) => f.texto).join(" | ");
    expect(fortes).toContain("O faturamento cresceu 30% em relação a maio.");
    expect(fortes).toContain("Boa entrada de clientes novas: 6 de 15");
  });
});
