import { describe, expect, it } from "vitest";
import { horaBrasilia, horariosParaEscolher, periodoDoDia, profissionaisPara, totais, type ProfissionalLink, type ServicoLink } from "../src/lib/carrinho-online";

const servicos: ServicoLink[] = [
  { id: "corte", nome: "Corte", categoria: "Cabelo", duracao_min: 30, preco_centavos: 8000 },
  { id: "escova", nome: "Escova", categoria: "Cabelo", duracao_min: 60, preco_centavos: 6000 },
  { id: "mao", nome: "Mão", categoria: "Unhas", duracao_min: 40, preco_centavos: 3500 },
];
const ana: ProfissionalLink = {
  id: "ana",
  nome: "Ana",
  servicos: [
    { id: "corte", duracao_min: 45, preco_centavos: 9500 },
    { id: "escova", duracao_min: null, preco_centavos: null },
  ],
};
const bia: ProfissionalLink = { id: "bia", nome: "Bia", servicos: [{ id: "corte", duracao_min: null, preco_centavos: null }, { id: "mao", duracao_min: null, preco_centavos: null }] };

describe("Carrinho da página pública", () => {
  it("só aparecem profissionais que fazem todos os serviços escolhidos", () => {
    expect(profissionaisPara(["corte"], [ana, bia]).map((p) => p.id)).toEqual(["ana", "bia"]);
    expect(profissionaisPara(["corte", "escova"], [ana, bia]).map((p) => p.id)).toEqual(["ana"]);
    expect(profissionaisPara(["escova", "mao"], [ana, bia])).toEqual([]);
    expect(profissionaisPara([], [ana, bia])).toEqual([]);
  });

  it("total soma tempo e preço; com profissional, valem os próprios dela", () => {
    expect(totais(["corte", "escova"], servicos)).toEqual({ minutos: 90, preco: 14000 });
    expect(totais(["corte", "escova"], servicos, ana)).toEqual({ minutos: 105, preco: 15500 });
    expect(totais(["corte"], servicos, bia)).toEqual({ minutos: 30, preco: 8000 });
  });

  it("preço escondido pelo salão: total sem preço", () => {
    const semPreco = servicos.map((s) => ({ ...s, preco_centavos: null }));
    expect(totais(["corte"], semPreco)).toEqual({ minutos: 30, preco: null });
  });

  it("qualquer uma: um horário por botão, com a primeira profissional livre na ordem do salão", () => {
    const lista = [
      { prof: "bia", inicio: "2027-03-10T13:00:00.000Z" },
      { prof: "ana", inicio: "2027-03-10T13:00:00.000Z" },
      { prof: "bia", inicio: "2027-03-10T12:30:00.000Z" },
    ];
    expect(horariosParaEscolher(lista, ["ana", "bia"], null)).toEqual([
      { prof: "bia", inicio: "2027-03-10T12:30:00.000Z" },
      { prof: "ana", inicio: "2027-03-10T13:00:00.000Z" },
    ]);
    expect(horariosParaEscolher(lista, ["ana", "bia"], "bia").map((h) => h.inicio)).toEqual(["2027-03-10T12:30:00.000Z", "2027-03-10T13:00:00.000Z"]);
  });

  it("hora e período em Brasília", () => {
    expect(horaBrasilia("2027-03-10T12:30:00.000Z")).toBe("09:30");
    expect(periodoDoDia("2027-03-10T12:30:00.000Z")).toBe("Manhã");
    expect(periodoDoDia("2027-03-10T17:00:00.000Z")).toBe("Tarde");
    expect(periodoDoDia("2027-03-10T21:30:00.000Z")).toBe("Noite");
  });
});
