import { describe, expect, it } from "vitest";
import { SLUG_VALIDO, sugerirSlug } from "../src/lib/link-online";

describe("Sugestão de endereço do link", () => {
  it("tira acentos, espaços e símbolos", () => {
    expect(sugerirSlug("Espaço da Maria!")).toBe("espaco-da-maria");
    expect(sugerirSlug("  Studio  Bela & Cia. ")).toBe("studio-bela-cia");
    expect(sugerirSlug("Salão Ção 2")).toBe("salao-cao-2");
  });

  it("o resultado é sempre um endereço válido (quando sobra algo)", () => {
    for (const nome of ["Espaço Persona", "A--B", "x".repeat(80) + " fim", "Ótica & Beleza"]) {
      const s = sugerirSlug(nome);
      expect(SLUG_VALIDO.test(s)).toBe(true);
      expect(s.length).toBeLessThanOrEqual(60);
    }
  });
});
