import { horaBrasilia } from "@/lib/carrinho-online";
import { nomeDiaSemana, somarDiasData } from "@/lib/recorrencia";

/**
 * Mensagens prontas que o salão envia pelo próprio WhatsApp (item 8 do agendamento online; manual e grátis).
 * Módulo puro: só monta o texto e o endereço do WhatsApp. Quem decide quem pode enviar é o banco.
 */
export type TipoMensagem = "confirmacao" | "lembrete";

export type DadosMensagem = {
  salao: string;
  cliente: string;
  itens: { servico: string; profissional: string; inicio: string }[];
  cancelamentoH: number;
  linkPessoal: string | null; // endereço completo do link pessoal, se o horário ainda vai acontecer
};

/** Dia (AAAA-MM-DD) no horário de Brasília. */
export const diaBrasilia = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

/** "Corte", "Corte e Escova", "Corte, Escova e Unha". */
export function juntarNomes(nomes: string[]): string {
  const u = [...new Set(nomes.map((n) => n.trim()).filter(Boolean))];
  if (u.length <= 1) return u[0] ?? "";
  return `${u.slice(0, -1).join(", ")} e ${u[u.length - 1]}`;
}

/** Primeiro nome, para a saudação. */
export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? "";

/** "hoje", "amanhã (terça, 15/12)" ou "terça, 15/12". */
export function quando(inicio: string, hoje: string): string {
  const d = diaBrasilia(inicio);
  const data = `${nomeDiaSemana(d)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
  if (d === hoje) return `hoje (${data})`;
  if (d === somarDiasData(hoje, 1)) return `amanhã (${data})`;
  return data;
}

export function textoMensagem(tipo: TipoMensagem, m: DadosMensagem, hoje: string): string {
  const primeiro = m.itens[0];
  if (!primeiro) return "";
  const nome = primeiroNome(m.cliente);
  const ola = nome ? `Olá, ${nome}!` : "Olá!";
  const servicos = juntarNomes(m.itens.map((i) => i.servico));
  const profissionais = juntarNomes(m.itens.map((i) => i.profissional));
  const linhaHorario = `${servicos}${profissionais ? ` com ${profissionais}` : ""}\n${quando(primeiro.inicio, hoje)} às ${horaBrasilia(primeiro.inicio)}`;
  const prazo = m.cancelamentoH > 0 ? ` (até ${m.cancelamentoH} ${m.cancelamentoH === 1 ? "hora" : "horas"} antes)` : "";

  const abertura =
    tipo === "confirmacao" ? `${ola} Seu horário em ${m.salao} está confirmado:` : `${ola} Passando para lembrar do seu horário em ${m.salao}:`;
  const fim = m.linkPessoal
    ? `${tipo === "confirmacao" ? "Para ver, desmarcar ou remarcar" : "Se precisar desmarcar ou remarcar"}${prazo}: ${m.linkPessoal}`
    : "Qualquer dúvida, é só responder esta mensagem.";
  return `${abertura}\n${linhaHorario}\n\n${fim}`;
}

/** Endereço que abre o WhatsApp com a conversa da cliente e o texto pronto. Celular com DDD (10 ou 11 números). */
export function linkWhatsAppComTexto(telefone: string | null | undefined, texto: string): string | null {
  const n = (telefone ?? "").replace(/\D/g, "");
  if (n.length !== 10 && n.length !== 11) return null;
  return `https://wa.me/55${n}?text=${encodeURIComponent(texto)}`;
}
