/**
 * Comissão com permuta e dívida (módulo puro; decisões da dona, 08/12/2026):
 * - a parte paga em permuta não gera comissão;
 * - a parte em dívida só gera quando a cliente pagar, e a soma dos recebimentos dá exatamente o que faltava.
 */
import { describe, expect, it } from "vitest";
import { calcularComanda, calcularLiberacaoDivida, proporcao, separarSemComissao, type ItemParaCalculo } from "@/lib/comissoes-comanda";
import { CONFIG_VAZIA, type LinhaConfigComissao } from "@/lib/comissoes-config";

const config: LinhaConfigComissao = { ...CONFIG_VAZIA, percentual_padrao: 5000 }; // 50%
const servico = (id: string, prof: string, total: number, assistentes: string[] = []): ItemParaCalculo => ({
  id,
  tipo: "servico",
  servicoId: "corte",
  profissionalId: prof,
  totalCentavos: total,
  assistentes,
});
const soma = (xs: { valor_centavos: number }[]) => xs.reduce((s, x) => s + x.valor_centavos, 0);

describe("Contas de apoio", () => {
  it("proporção arredonda ao centavo mais próximo", () => {
    expect(proporcao(10000, 1, 3)).toBe(3333);
    expect(proporcao(10000, 2, 3)).toBe(6667);
    expect(proporcao(5, 1, 2)).toBe(3);
    expect(proporcao(100, 5, 0)).toBe(0);
  });

  it("divide permuta e dívida entre os itens sem passar do valor de cada um", () => {
    const r = separarSemComissao([10000, 5000], 6000, 9000, 15000);
    expect(r.permuta).toEqual([4000, 2000]);
    expect(r.divida).toEqual([6000, 3000]);
    const tudo = separarSemComissao([3333, 3333, 3334], 10000, 0, 10000);
    expect(tudo.permuta.reduce((a, b) => a + b, 0)).toBe(10000);
  });
});

describe("Comissão ao fechar a comanda", () => {
  it("sem permuta nem dívida: igual a antes (snapshot sem campos novos)", () => {
    const r = calcularComanda({ itens: [servico("i1", "ana", 10000)], taxaTotalCentavos: 0, config, regras: [] });
    expect(r.lancamentos).toEqual([{ item_id: "i1", profissional_id: "ana", papel: "profissional", valor_centavos: 5000 }]);
    expect(r.itens[0].snapshot).not.toHaveProperty("dividaCentavos");
  });

  it("tudo em permuta: nenhuma comissão", () => {
    const r = calcularComanda({ itens: [servico("i1", "ana", 10000)], taxaTotalCentavos: 0, config, regras: [], permutaCentavos: 10000, totalComandaCentavos: 10000 });
    expect(r.lancamentos).toEqual([]);
    expect(r.itens[0].snapshot).toMatchObject({ permutaCentavos: 10000, dividaCentavos: 0 });
  });

  it("metade em permuta, metade no cartão com taxa: comissão só da metade paga, menos a taxa", () => {
    const c = { ...config, descontar_taxa_cartao: true };
    const r = calcularComanda({ itens: [servico("i1", "ana", 10000)], taxaTotalCentavos: 200, config: c, regras: [], permutaCentavos: 5000, totalComandaCentavos: 10000 });
    expect(r.lancamentos.map((l) => l.valor_centavos)).toEqual([2400]); // (5000 - 200) × 50%
  });

  it("dívida: a parte em dívida fica guardada no snapshot e não gera comissão agora", () => {
    const r = calcularComanda({ itens: [servico("i1", "ana", 10000)], taxaTotalCentavos: 0, config, regras: [], dividaCentavos: 6000, totalComandaCentavos: 10000 });
    expect(r.lancamentos.map((l) => l.valor_centavos)).toEqual([2000]);
    expect(r.itens[0].snapshot).toMatchObject({ dividaCentavos: 6000, permutaCentavos: 0, assistentesIds: [] });
  });

  it("assistente com valor fixo acompanha a parte que gera comissão", () => {
    const c: LinhaConfigComissao = { ...config, assistente_base: "valor_fixo", assistente_valor: 1000, assistente_quem_paga: "salao" };
    const r = calcularComanda({ itens: [servico("i1", "ana", 10000, ["carla"])], taxaTotalCentavos: 0, config: c, regras: [], permutaCentavos: 5000, totalComandaCentavos: 10000 });
    expect(r.lancamentos).toEqual([
      { item_id: "i1", profissional_id: "ana", papel: "profissional", valor_centavos: 2500 },
      { item_id: "i1", profissional_id: "carla", papel: "assistente", valor_centavos: 500 },
    ]);
  });
});

describe("Comissão liberada quando a cliente paga a dívida", () => {
  const fechar = (c: LinhaConfigComissao = config, assistentes: string[] = []) =>
    calcularComanda({
      itens: [servico("i1", "ana", 10000, assistentes), servico("i2", "bia", 5000)],
      taxaTotalCentavos: 0,
      config: c,
      regras: [],
      dividaCentavos: 15000,
      totalComandaCentavos: 15000,
    });
  const itens = (r: ReturnType<typeof fechar>) =>
    r.itens.map((x, n) => ({ id: x.item_id, profissionalId: n === 0 ? "ana" : "bia", snapshot: x.snapshot }));

  it("pagamento de tudo de uma vez libera a comissão inteira", () => {
    const r = fechar();
    expect(r.lancamentos).toEqual([]);
    const l = calcularLiberacaoDivida({ itens: itens(r), dividaTotalCentavos: 15000, quitadoAntesCentavos: 0, valorCentavos: 15000, taxaCentavos: 0 });
    expect(l.map((x) => [x.profissional_id, x.valor_centavos])).toEqual([
      ["ana", 5000],
      ["bia", 2500],
    ]);
    expect(l[0].snapshot).toMatchObject({ tipo: "divida_paga", liberadoCentavos: 10000 });
  });

  it("pagamentos em partes somam exatamente a comissão inteira", () => {
    const r = fechar();
    const partes = [3333, 3333, 8334];
    let antes = 0;
    const todos = partes.flatMap((v) => {
      const l = calcularLiberacaoDivida({ itens: itens(r), dividaTotalCentavos: 15000, quitadoAntesCentavos: antes, valorCentavos: v, taxaCentavos: 0 });
      antes += v;
      return l;
    });
    expect(soma(todos.filter((x) => x.profissional_id === "ana"))).toBe(5000);
    expect(soma(todos.filter((x) => x.profissional_id === "bia"))).toBe(2500);
  });

  it("pagamento no cartão: desconta a taxa daquele recebimento quando o salão escolheu descontar", () => {
    const c = { ...config, descontar_taxa_cartao: true };
    const r = fechar(c);
    const l = calcularLiberacaoDivida({ itens: itens(r), dividaTotalCentavos: 15000, quitadoAntesCentavos: 0, valorCentavos: 15000, taxaCentavos: 300 });
    expect(soma(l)).toBe(7350); // (15000 - 300) × 50%
  });

  it("assistente do item também recebe a parte dela quando a dívida é paga", () => {
    const c: LinhaConfigComissao = { ...config, assistente_base: "percentual_comissao", assistente_valor: 2000, assistente_quem_paga: "profissional" };
    const r = fechar(c, ["carla"]);
    const l = calcularLiberacaoDivida({ itens: itens(r), dividaTotalCentavos: 15000, quitadoAntesCentavos: 0, valorCentavos: 15000, taxaCentavos: 0 });
    expect(l.map((x) => [x.profissional_id, x.papel, x.valor_centavos])).toEqual([
      ["ana", "profissional", 4000],
      ["carla", "assistente", 1000],
      ["bia", "profissional", 2500],
    ]);
  });

  it("item sem dívida não libera nada; pagar além do que faltava não libera a mais", () => {
    const r = calcularComanda({ itens: [servico("i1", "ana", 10000)], taxaTotalCentavos: 0, config, regras: [] });
    const it1 = [{ id: "i1", profissionalId: "ana", snapshot: r.itens[0].snapshot }];
    expect(calcularLiberacaoDivida({ itens: it1, dividaTotalCentavos: 0, quitadoAntesCentavos: 0, valorCentavos: 1000, taxaCentavos: 0 })).toEqual([]);
    const d = fechar();
    const l = calcularLiberacaoDivida({ itens: itens(d), dividaTotalCentavos: 15000, quitadoAntesCentavos: 15000, valorCentavos: 1000, taxaCentavos: 0 });
    expect(l).toEqual([]);
  });
});
