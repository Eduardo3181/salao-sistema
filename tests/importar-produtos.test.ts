/**
 * Importar produtos de outro sistema: leitura da planilha (módulo puro).
 */
import { describe, expect, it } from "vitest";
import { encontrarColunas, lerPlanilha } from "@/lib/importacao";

const hoje = "2026-12-04";

describe("Planilha de produtos", () => {
  it("reconhece títulos comuns de outros sistemas, sem confundir custo com preço", () => {
    expect(encontrarColunas(["Produto", "Preço de custo", "Preço de venda"], "produtos")).toEqual({ nome: 0, custo: 1, preco: 2 });
    expect(encontrarColunas(["Descrição", "Valor", "Valor de compra"], "produtos")).toEqual({ nome: 0, preco: 1, custo: 2 });
    expect(encontrarColunas(["Nome do produto", "Venda (R$)", "Custo (R$)"], "produtos")).toEqual({ nome: 0, preco: 1, custo: 2 });
  });

  it("lê preço e custo em formatos variados; custo é opcional", () => {
    const r = lerPlanilha(
      [
        ["Produtos", null, null],
        ["Nome", "Preço", "Custo"],
        ["Shampoo 300ml", "R$ 45,00", 20],
        ["Esmalte", 12.5, ""],
        ["Máscara", "60", "-"],
        ["Shampoo 300ml", 45, 20], // repetido
        ["Sem preço", "", ""],
        ["Custo errado", 10, "abc"],
      ],
      "produtos",
      hoje,
    );
    expect(r.linhaTitulos).toBe(1);
    expect(r.validas).toEqual([
      { linha: 3, nome: "Shampoo 300ml", preco_centavos: 4500, custo_centavos: 2000, categoria: null, marca: null },
      { linha: 4, nome: "Esmalte", preco_centavos: 1250, custo_centavos: null, categoria: null, marca: null },
      { linha: 5, nome: "Máscara", preco_centavos: 6000, custo_centavos: null, categoria: null, marca: null },
    ]);
    expect(r.erros.map((e) => [e.linha, e.motivo.split(" (")[0]])).toEqual([
      [6, "repetido na planilha"],
      [7, "preço de venda inválido"],
      [8, "custo inválido"],
    ]);
  });

  it("lê categoria e marca quando a planilha tem", () => {
    const r = lerPlanilha(
      [
        ["Produto", "Grupo", "Fabricante", "Preço"],
        ["Shampoo", "Cabelo", "Marca X", 45],
        ["Esmalte", "", "", 12],
      ],
      "produtos",
      hoje,
    );
    expect(r.colunas).toMatchObject({ categoria: "Grupo", marca: "Fabricante" });
    expect(r.validas.map((v) => [v.nome, v.categoria, v.marca])).toEqual([
      ["Shampoo", "Cabelo", "Marca X"],
      ["Esmalte", null, null],
    ]);
  });

  it("exige nome e preço de venda", () => {
    expect(lerPlanilha([["Produto", "Custo"]], "produtos", hoje).faltando).toEqual(["preco"]);
  });
});
