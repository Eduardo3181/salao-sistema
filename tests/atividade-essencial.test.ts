/** Registro de atividades da tela Início: só correções e ações sensíveis (pedido da dona, 11/12/2026). */
import { describe, expect, it } from "vitest";
import { atividadeEssencial, type RegistroAuditoria } from "@/lib/salao";

const r = (entidade: string, acao: string, antes: Record<string, unknown> | null, depois: Record<string, unknown> | null): RegistroAuditoria =>
  ({ id: 1, user_id: null, acao, entidade, entidade_id: null, antes, depois, em: "2026-12-11T12:00:00Z" }) as unknown as RegistroAuditoria;

describe("Atividades que aparecem no Início", () => {
  it("não mostra agenda, clientes nem cadastros", () => {
    expect(atividadeEssencial(r("agendamentos", "insert", null, { situacao: "agendado" }))).toBe(false);
    expect(atividadeEssencial(r("agendamentos", "update", { situacao: "agendado" }, { situacao: "cancelado" }))).toBe(false);
    expect(atividadeEssencial(r("agendamento_itens", "update", { inicio: "a" }, { inicio: "b" }))).toBe(false);
    expect(atividadeEssencial(r("clientes", "insert", null, { id: "x" }))).toBe(false);
    expect(atividadeEssencial(r("servicos", "insert", null, { preco_centavos: 5000 }))).toBe(false);
  });

  it("não mostra abrir, lançar, receber nem fechar comanda", () => {
    expect(atividadeEssencial(r("comandas", "insert", null, { situacao: "aberta" }))).toBe(false);
    expect(atividadeEssencial(r("comanda_itens", "insert", null, { total_centavos: 5000 }))).toBe(false);
    expect(atividadeEssencial(r("pagamentos", "insert", null, { valor_centavos: 5000 }))).toBe(false);
    expect(atividadeEssencial(r("comandas", "update", { situacao: "aberta" }, { situacao: "fechada" }))).toBe(false);
    expect(atividadeEssencial(r("comandas", "update", { comissao_calculada_em: null }, { comissao_calculada_em: "x" }))).toBe(false);
    expect(atividadeEssencial(r("comanda_itens", "update", { regra_snapshot: null, total_centavos: 5000 }, { regra_snapshot: { p: 50 }, total_centavos: 5000 }))).toBe(false);
  });

  it("não mostra o dia a dia do caixa nem outras movimentações", () => {
    expect(atividadeEssencial(r("caixas", "insert", null, { situacao: "aberto" }))).toBe(false);
    expect(atividadeEssencial(r("caixas", "update", { situacao: "aberto" }, { situacao: "fechado" }))).toBe(false);
    for (const e of ["caixa_movimentos", "despesas", "vales", "caixinhas", "clientes_saldo", "pagamentos_comissao"])
      expect(atividadeEssencial(r(e, "insert", null, { x: 1 }))).toBe(false);
  });

  it("mostra reabertura e cancelamento de comanda e desconto", () => {
    expect(atividadeEssencial(r("comandas", "update", { situacao: "fechada" }, { situacao: "aberta" }))).toBe(true);
    expect(atividadeEssencial(r("comandas", "update", { situacao: "aberta" }, { situacao: "cancelada" }))).toBe(true);
    expect(atividadeEssencial(r("comandas", "update", { desconto_centavos: 0 }, { desconto_centavos: 1000 }))).toBe(true);
  });

  it("mostra serviço cancelado, trocado ou com valor alterado e pagamento excluído", () => {
    expect(atividadeEssencial(r("comanda_itens", "update", { removido_em: null }, { removido_em: "x" }))).toBe(true);
    expect(atividadeEssencial(r("comanda_itens", "update", { servico_id: "a" }, { servico_id: "b" }))).toBe(true);
    expect(atividadeEssencial(r("comanda_itens", "update", { total_centavos: 5000 }, { total_centavos: 4000 }))).toBe(true);
    expect(atividadeEssencial(r("pagamentos", "update", { removido_em: null }, { removido_em: "x" }))).toBe(true);
  });

  it("mostra reabertura de caixa e mudanças de comissão, configuração e preço", () => {
    expect(atividadeEssencial(r("caixas", "update", { situacao: "fechado" }, { situacao: "aberto" }))).toBe(true);
    expect(atividadeEssencial(r("regras_comissao", "insert", null, { x: 1 }))).toBe(true);
    expect(atividadeEssencial(r("configuracao_salao", "update", { a: 1 }, { a: 2 }))).toBe(true);
    expect(atividadeEssencial(r("servicos", "update", { preco_centavos: 5000 }, { preco_centavos: 6000 }))).toBe(true);
    expect(atividadeEssencial(r("servicos", "update", { preco_centavos: 5000, nome: "A" }, { preco_centavos: 5000, nome: "B" }))).toBe(false);
  });
});
