/** Leitura da planilha do histórico do sistema anterior (11/12/2026). Módulo puro. */
import { describe, expect, it } from "vitest";
import { converterDataAtendimento, lerPlanilha } from "@/lib/importacao";

const hoje = "2026-12-11";

describe("Histórico antigo: leitura da planilha", () => {
  it("acha as colunas com nomes comuns de outros sistemas", () => {
    const r = lerPlanilha(
      [
        ["Relatório de atendimentos"],
        ["Data do atendimento", "Nome do cliente", "Celular", "Procedimento", "Colaborador", "Valor total"],
        ["10/05/2024 14:30", "Maria Exemplo", "(11) 98765-4321", "Corte feminino", "Ana", "R$ 80,00"],
        [45000, "joão exemplo", "", "Barba", "", ""],
      ],
      "historico",
      hoje,
    );
    expect(r.faltando).toEqual([]);
    expect(r.linhaTitulos).toBe(1);
    expect(r.validas).toEqual([
      { linha: 3, data: "2024-05-10", cliente: "Maria Exemplo", telefone: "11987654321", servico: "Corte feminino", profissional: "Ana", valor_centavos: 8000 },
      { linha: 4, data: "2023-03-15", cliente: "joão exemplo", telefone: null, servico: "Barba", profissional: null, valor_centavos: null },
    ]);
  });

  it("recusa data no futuro ou inválida, serviço vazio e valor ilegível", () => {
    const r = lerPlanilha(
      [
        ["Data", "Cliente", "Serviço", "Valor"],
        ["10/05/2030", "Maria Exemplo", "Corte", "80"],
        ["31/02/2024", "Maria Exemplo", "Corte", "80"],
        ["10/05/2024", "Maria Exemplo", "", "80"],
        ["10/05/2024", "Maria Exemplo", "Corte", "oitenta"],
        ["10/05/2024", "Maria Exemplo", "Corte", "80"],
      ],
      "historico",
      hoje,
    );
    expect(r.validas).toHaveLength(1);
    expect(r.erros.map((e) => e.linha)).toEqual([2, 3, 4, 5]);
  });

  it("a mesma cliente com o mesmo serviço no mesmo dia não é tratada como repetida", () => {
    const r = lerPlanilha(
      [
        ["Data", "Cliente", "Serviço"],
        ["10/05/2024", "Maria Exemplo", "Esmalte"],
        ["10/05/2024", "Maria Exemplo", "Esmalte"],
      ],
      "historico",
      hoje,
    );
    expect(r.validas).toHaveLength(2);
  });

  it("aceita mais de 2000 linhas", () => {
    const linhas = [["Data", "Cliente", "Serviço"], ...Array.from({ length: 2500 }, () => ["10/05/2024", "Maria Exemplo", "Corte"])];
    expect(lerPlanilha(linhas, "historico", hoje).validas).toHaveLength(2500);
  });

  it("data do atendimento: de 1990 até hoje", () => {
    expect(converterDataAtendimento("01/01/1989", hoje)).toBeNull();
    expect(converterDataAtendimento("2026-12-11", hoje)).toBe("2026-12-11");
    expect(converterDataAtendimento("", hoje)).toBeNull();
  });
});
