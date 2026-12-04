import { describe, expect, it } from "vitest";
import { filtrarOpcoes, simplificar } from "@/components/buscar-opcao";

const servicos = [
  { id: "1", nome: "Corte Feminino", detalhe: "Cabelo" },
  { id: "2", nome: "Escovação Progressiva", detalhe: "Cabelo" },
  { id: "3", nome: "Escova 1", detalhe: "Cabelo" },
  { id: "4", nome: "Pé e Mão", detalhe: "Unhas" },
  { id: "5", nome: "Mão", detalhe: "Unhas" },
];
const nomes = (busca: string) => filtrarOpcoes(servicos, busca).map((s) => s.nome);

describe("Busca com lupa (serviços e produtos)", () => {
  it("ignora acento e maiúsculas", () => {
    expect(simplificar("Escovação PROGRESSIVA")).toBe("escovacao progressiva");
    expect(nomes("escovacao")).toEqual(["Escovação Progressiva"]);
    expect(nomes("ESC")).toEqual(["Escovação Progressiva", "Escova 1"]);
  });

  it("aceita pedaços de palavras em qualquer ordem", () => {
    expect(nomes("pe mao")).toEqual(["Pé e Mão"]);
    expect(nomes("mao pe")).toEqual(["Pé e Mão"]);
  });

  it("procura também na categoria", () => {
    expect(nomes("unhas")).toEqual(["Pé e Mão", "Mão"]);
    expect(nomes("cabelo corte")).toEqual(["Corte Feminino"]);
  });

  it("busca vazia mostra tudo; sem resultado devolve lista vazia", () => {
    expect(nomes("  ")).toHaveLength(5);
    expect(nomes("depilação")).toEqual([]);
  });
});
