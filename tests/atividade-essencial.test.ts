/** Registro de atividades da tela Início: só o essencial (pedido da dona, 10/12/2026). */
import { describe, expect, it } from "vitest";
import { atividadeEssencial, type RegistroAuditoria } from "@/lib/salao";

const r = (entidade: string, acao: string, antes: Record<string, unknown> | null, depois: Record<string, unknown> | null): RegistroAuditoria =>
  ({ id: 1, user_id: null, acao, entidade, entidade_id: null, antes, depois, em: "2026-12-10T12:00:00Z" }) as unknown as RegistroAuditoria;

describe("Atividades essenciais", () => {
  it("não mostra agenda, clientes nem cadastros", () => {
    expect(atividadeEssencial(r("agendamentos", "insert", null, { situacao: "agendado" }))).toBe(false);
    expect(atividadeEssencial(r("agendamento_itens", "update", { inicio: "a" }, { inicio: "b" }))).toBe(false);
    expect(atividadeEssencial(r("clientes", "insert", null, { id: "x" }))).toBe(false);
    expect(atividadeEssencial(r("servicos", "insert", null, { preco_centavos: 5000 }))).toBe(false);
    expect(atividadeEssencial(r("horarios_funcionamento", "update", {}, {}))).toBe(false);
  });

  it("não mostra abrir comanda, lançar serviço nem o cálculo automático de comissão", () => {
    expect(atividadeEssencial(r("comandas", "insert", null, { situacao: "aberta" }))).toBe(false);
    expect(atividadeEssencial(r("comanda_itens", "insert", null, { total_centavos: 5000 }))).toBe(false);
    expect(atividadeEssencial(r("comandas", "update", { comissao_calculada_em: null, atualizado_em: "a" }, { comissao_calculada_em: "x", atualizado_em: "b" }))).toBe(false);
    expect(atividadeEssencial(r("comanda_itens", "update", { regra_snapshot: null, total_centavos: 5000 }, { regra_snapshot: { p: 50 }, total_centavos: 5000 }))).toBe(false);
  });

  it("mostra reabrir, fechar, cancelar, desconto e mudanças nos itens da comanda", () => {
    expect(atividadeEssencial(r("comandas", "update", { situacao: "fechada" }, { situacao: "aberta" }))).toBe(true);
    expect(atividadeEssencial(r("comandas", "update", { situacao: "aberta" }, { situacao: "fechada" }))).toBe(true);
    expect(atividadeEssencial(r("comandas", "update", { desconto_centavos: 0 }, { desconto_centavos: 1000 }))).toBe(true);
    expect(atividadeEssencial(r("comanda_itens", "update", { total_centavos: 5000 }, { total_centavos: 4000 }))).toBe(true);
    expect(atividadeEssencial(r("comanda_itens", "update", { removido_em: null }, { removido_em: "x" }))).toBe(true);
  });

  it("mostra o que mexe com dinheiro", () => {
    for (const e of ["pagamentos", "caixas", "caixa_movimentos", "despesas", "vales", "pagamentos_comissao", "regras_comissao", "taxas_cartao", "clientes_saldo", "caixinhas"])
      expect(atividadeEssencial(r(e, "insert", null, { x: 1 }))).toBe(true);
  });

  it("serviço e produto: só mudança de preço ou custo", () => {
    expect(atividadeEssencial(r("servicos", "update", { preco_centavos: 5000, nome: "A" }, { preco_centavos: 6000, nome: "A" }))).toBe(true);
    expect(atividadeEssencial(r("servicos", "update", { preco_centavos: 5000, nome: "A" }, { preco_centavos: 5000, nome: "B" }))).toBe(false);
    expect(atividadeEssencial(r("produtos", "update", { custo_centavos: 100 }, { custo_centavos: 200 }))).toBe(true);
  });
});
