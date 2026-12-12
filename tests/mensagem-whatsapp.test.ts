import { describe, expect, it } from "vitest";
import { juntarNomes, linkWhatsAppComTexto, quando, textoMensagem, type DadosMensagem } from "@/lib/mensagem-whatsapp";

// 15/12/2026 é terça-feira. 13h UTC = 10h em Brasília.
const base: DadosMensagem = {
  salao: "Salão Fictício",
  cliente: "Maria Teste da Silva",
  itens: [
    { servico: "Corte", profissional: "Ana", inicio: "2026-12-15T13:00:00Z" },
    { servico: "Escova", profissional: "Ana", inicio: "2026-12-15T13:30:00Z" },
  ],
  cancelamentoH: 24,
  linkPessoal: "https://exemplo.test/meu-horario/abc",
};

describe("Mensagem pronta do WhatsApp", () => {
  it("confirmação com link pessoal e prazo", () => {
    expect(textoMensagem("confirmacao", base, "2026-12-10")).toBe(
      "Olá, Maria! Seu horário em Salão Fictício está confirmado:\nCorte e Escova com Ana\nterça, 15/12 às 10:00\n\nPara ver, desmarcar ou remarcar (até 24 horas antes): https://exemplo.test/meu-horario/abc",
    );
  });

  it("lembrete diz 'amanhã' ou 'hoje' e, sem link, convida a responder", () => {
    const t = textoMensagem("lembrete", { ...base, linkPessoal: null }, "2026-12-14");
    expect(t).toBe("Olá, Maria! Passando para lembrar do seu horário em Salão Fictício:\nCorte e Escova com Ana\namanhã (terça, 15/12) às 10:00\n\nQualquer dúvida, é só responder esta mensagem.");
    expect(textoMensagem("lembrete", base, "2026-12-15")).toContain("hoje (terça, 15/12) às 10:00");
  });

  it("prazo de 1 hora e sem prazo", () => {
    expect(textoMensagem("lembrete", { ...base, cancelamentoH: 1 }, "2026-12-10")).toContain("(até 1 hora antes)");
    expect(textoMensagem("lembrete", { ...base, cancelamentoH: 0 }, "2026-12-10")).toContain("Se precisar desmarcar ou remarcar: https://");
  });

  it("junta nomes sem repetir", () => {
    expect(juntarNomes(["Ana"])).toBe("Ana");
    expect(juntarNomes(["Ana", "Bia", "Ana", "Cris"])).toBe("Ana, Bia e Cris");
    expect(juntarNomes([])).toBe("");
  });

  it("horário perto da meia-noite usa o dia de Brasília", () => {
    expect(quando("2026-12-16T02:30:00Z", "2026-12-15")).toBe("hoje (terça, 15/12)");
  });

  it("endereço do WhatsApp: só celular com DDD; texto codificado", () => {
    expect(linkWhatsAppComTexto("11988887777", "Olá & até já")).toBe("https://wa.me/5511988887777?text=Ol%C3%A1%20%26%20at%C3%A9%20j%C3%A1");
    expect(linkWhatsAppComTexto("1133334444", "x")).toBe("https://wa.me/551133334444?text=x");
    expect(linkWhatsAppComTexto("123", "x")).toBeNull();
    expect(linkWhatsAppComTexto(null, "x")).toBeNull();
  });
});
