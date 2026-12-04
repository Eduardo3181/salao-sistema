import { describe, expect, it } from "vitest";
import { atalhosDePeriodo } from "@/lib/periodos";

describe("Atalhos de um dia só (relatórios e comissões)", () => {
  it("Hoje e Ontem vêm primeiro e são de um dia", () => {
    const atalhos = atalhosDePeriodo("2026-12-04");
    expect(atalhos.slice(0, 2)).toEqual([
      { id: "hoje", rotulo: "Hoje", periodo: { de: "2026-12-04", ate: "2026-12-04" } },
      { id: "ontem", rotulo: "Ontem", periodo: { de: "2026-12-03", ate: "2026-12-03" } },
    ]);
  });

  it("Ontem na virada do mês e do ano", () => {
    expect(atalhosDePeriodo("2027-01-01").find((a) => a.id === "ontem")!.periodo).toEqual({ de: "2026-12-31", ate: "2026-12-31" });
    expect(atalhosDePeriodo("2026-03-01").find((a) => a.id === "ontem")!.periodo).toEqual({ de: "2026-02-28", ate: "2026-02-28" });
  });
});
