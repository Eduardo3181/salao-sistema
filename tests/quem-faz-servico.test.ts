import { describe, expect, it } from "vitest";
import { fazServico, profissionalParaServico, type QuemFaz } from "@/lib/servicos";

const quemFaz: QuemFaz = { unha: ["manicure"], corte: ["cabelo1", "cabelo2"] };
const todos = [{ id: "manicure" }, { id: "cabelo1" }, { id: "cabelo2" }];

describe("Quem faz cada serviço na marcação da equipe (pedido da dona, 29/12/2026)", () => {
  it("só quem está marcado faz o serviço", () => {
    expect(todos.filter((p) => fazServico(quemFaz, "unha", p.id)).map((p) => p.id)).toEqual(["manicure"]);
    expect(todos.filter((p) => fazServico(quemFaz, "corte", p.id)).map((p) => p.id)).toEqual(["cabelo1", "cabelo2"]);
  });

  it("serviço que ninguém marcou fica liberado para todos", () => {
    expect(todos.every((p) => fazServico(quemFaz, "novo", p.id))).toBe(true);
    expect(fazServico({ novo: [] }, "novo", "manicure")).toBe(true);
  });

  it("mantém o profissional atual quando ele faz o serviço", () => {
    expect(profissionalParaServico(quemFaz, "corte", "cabelo2", todos)).toBe("cabelo2");
    expect(profissionalParaServico(quemFaz, "novo", "manicure", todos)).toBe("manicure");
  });

  it("troca sozinho quando só uma pessoa faz", () => {
    expect(profissionalParaServico(quemFaz, "unha", "cabelo1", todos)).toBe("manicure");
  });

  it("com mais de uma possível, pede para escolher", () => {
    expect(profissionalParaServico(quemFaz, "corte", "manicure", todos)).toBe("");
  });
});
