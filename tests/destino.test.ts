import { describe, expect, it } from "vitest";
import { destinoSeguro } from "@/lib/destino";

describe("Destino depois de um link de e-mail", () => {
  it("aceita só destinos da lista", () => {
    expect(destinoSeguro("/redefinir-senha")).toBe("/redefinir-senha");
  });
  it("qualquer outra coisa vai para o painel (ninguém usa o link para levar a outro site)", () => {
    for (const x of [null, undefined, "", "/clientes", "https://golpe.example", "//golpe.example", "/redefinir-senha/../x", "/\golpe.example"]) {
      expect(destinoSeguro(x)).toBe("/painel");
    }
  });
});
