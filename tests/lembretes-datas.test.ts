import { describe, expect, it } from "vitest";
import { dataBrasil, somarPrazo } from "@/lib/lembretes";

describe("Data do lembrete de retorno", () => {
  it("soma semanas, passando de mês e de ano", () => {
    expect(somarPrazo("2026-12-08", { quantidade: 4, unidade: "semana" })).toBe("2027-01-05");
    expect(somarPrazo("2026-02-25", { quantidade: 1, unidade: "semana" })).toBe("2026-03-04");
  });

  it("soma meses; dia que não existe vira o último do mês", () => {
    expect(somarPrazo("2026-12-08", { quantidade: 1, unidade: "mes" })).toBe("2027-01-08");
    expect(somarPrazo("2027-01-31", { quantidade: 1, unidade: "mes" })).toBe("2027-02-28");
    expect(somarPrazo("2028-01-31", { quantidade: 1, unidade: "mes" })).toBe("2028-02-29");
    expect(somarPrazo("2026-08-31", { quantidade: 6, unidade: "mes" })).toBe("2027-02-28");
  });

  it("mostra no formato brasileiro", () => {
    expect(dataBrasil("2027-01-05")).toBe("05/01/2027");
  });
});
