"use server";

import { revalidatePath } from "next/cache";
import { converterDataAtendimento, LIMITE_LINHAS, type ClienteImportado, type HistoricoImportado, type ProdutoImportado, type ServicoImportado, type TipoImportacao } from "@/lib/importacao";
import { hojeEmBrasilia } from "@/lib/telefone-data";
import { exigirSalao } from "@/lib/sessao";

export type ResultadoImportacao = { erro?: string; mensagem?: string };
type TipoCadastro = Exclude<TipoImportacao, "historico">;

const FUNCAO: Record<TipoCadastro, string> = {
  clientes: "importar_clientes",
  servicos: "importar_servicos",
  produtos: "importar_produtos",
};
const TELA: Record<TipoCadastro, string> = { clientes: "/clientes", servicos: "/servicos", produtos: "/produtos" };

/** Manda só os campos esperados (nada de "linha" ou campos extras). */
function limpar(tipo: TipoCadastro, linhas: (ClienteImportado | ServicoImportado | ProdutoImportado)[]) {
  if (tipo === "clientes")
    return (linhas as ClienteImportado[]).map(({ nome, telefone, nascimento, observacoes }) => ({ nome, telefone, nascimento, observacoes }));
  if (tipo === "servicos")
    return (linhas as ServicoImportado[]).map(({ nome, categoria, duracao_min, preco_centavos }) => ({ nome, categoria, duracao_min, preco_centavos }));
  return (linhas as ProdutoImportado[]).map(({ nome, preco_centavos, custo_centavos, categoria, marca }) => ({
    nome,
    preco_centavos,
    custo_centavos,
    categoria,
    marca,
  }));
}

/**
 * Recebe só as linhas já conferidas na prévia (o arquivo nunca sai do navegador).
 * O banco confere de novo a permissão e cada valor, e desfaz tudo se algo estiver errado.
 */
export async function importar(
  tipo: TipoCadastro,
  linhas: (ClienteImportado | ServicoImportado | ProdutoImportado)[],
): Promise<ResultadoImportacao> {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) return { erro: "Só o gestor pode importar planilhas." };
  if (!FUNCAO[tipo]) return { erro: "Tipo de planilha inválido." };
  if (!Array.isArray(linhas) || linhas.length === 0) return { erro: "Nenhuma linha para importar." };
  if (linhas.length > LIMITE_LINHAS) return { erro: `Envie no máximo ${LIMITE_LINHAS} linhas por vez.` };

  const { data, error } = await supabase.rpc(FUNCAO[tipo], { p_salao_id: salao.salaoId, p_linhas: limpar(tipo, linhas) });
  if (error) {
    console.error("importar falhou:", tipo, error.code); // só o código: nada de dado pessoal no registro
    return { erro: "Não foi possível importar. Nada foi gravado. Confira a planilha e tente de novo." };
  }

  revalidatePath(TELA[tipo]);
  revalidatePath("/painel");
  const r = data as Record<string, number>;
  const mensagem: Record<TipoCadastro, string> = {
    clientes: `${r.inseridas} cliente(s) importada(s). ${r.ja_existiam} já existiam e foram puladas.`,
    servicos: `${r.inseridos} serviço(s) importado(s). ${r.ja_existiam} já existiam e foram pulados. ${r.categorias_criadas} categoria(s) nova(s).`,
    produtos: `${r.inseridos} produto(s) importado(s). ${r.ja_existiam} já existiam e foram pulados.`,
  };
  return { mensagem: mensagem[tipo] };
}

// ---------------------------------------------------------------------------
// Histórico do sistema anterior (pedido da dona, 11/12/2026): só consulta na ficha da cliente.
// A tela manda em partes de até 1000 linhas, todas com o mesmo "lote" (para dar para desfazer).
// ---------------------------------------------------------------------------
export type ParteHistorico = { ok: true; inseridas: number; repetidas: number; clientesNovas: number } | { ok: false; erro: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function importarHistorico(linhas: HistoricoImportado[], lote: string): Promise<ParteHistorico> {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) return { ok: false, erro: "Só o gestor pode importar o histórico." };
  if (!UUID.test(lote)) return { ok: false, erro: "Importação inválida." };
  if (!Array.isArray(linhas) || linhas.length === 0 || linhas.length > 1000) return { ok: false, erro: "Envie de 1 a 1000 linhas por vez." };
  const hoje = hojeEmBrasilia();
  const limpas = linhas.map((l) => ({
    data: converterDataAtendimento(String(l.data ?? ""), hoje),
    cliente: String(l.cliente ?? "").slice(0, 120),
    telefone: l.telefone && /^\d{10,11}$/.test(l.telefone) ? l.telefone : null,
    servico: String(l.servico ?? "").slice(0, 120),
    profissional: l.profissional ? String(l.profissional).slice(0, 120) : null,
    valor_centavos: Number.isSafeInteger(l.valor_centavos) && (l.valor_centavos as number) >= 0 ? l.valor_centavos : null,
  }));
  if (limpas.some((l) => !l.data || l.cliente.trim().length < 2 || !l.servico.trim())) return { ok: false, erro: "Há linhas inválidas. Leia a planilha de novo." };

  const { data, error } = await supabase.rpc("importar_historico", { p_salao_id: salao.salaoId, p_linhas: limpas, p_lote: lote });
  if (error) {
    console.error("importarHistorico falhou:", error.code); // só o código: nada de dado pessoal no registro
    return { ok: false, erro: "Não foi possível gravar esta parte. Tente de novo: o que já entrou não se repete." };
  }
  const r = data as { inseridas: number; repetidas: number; clientes_novas: number };
  return { ok: true, inseridas: r.inseridas, repetidas: r.repetidas, clientesNovas: r.clientes_novas };
}

export async function desfazerImportacaoHistorico(lote: string): Promise<{ ok: true; apagadas: number } | { ok: false; erro: string }> {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) return { ok: false, erro: "Só o gestor pode desfazer a importação." };
  if (!UUID.test(lote)) return { ok: false, erro: "Importação inválida." };
  const { data, error } = await supabase.rpc("desfazer_importacao_historico", { p_salao_id: salao.salaoId, p_lote: lote });
  if (error) {
    console.error("desfazerImportacaoHistorico falhou:", error.code);
    return { ok: false, erro: "Não foi possível desfazer. Tente de novo." };
  }
  revalidatePath("/clientes");
  return { ok: true, apagadas: Number(data ?? 0) };
}

/** Depois de mandar todas as partes: atualiza as telas de clientes. */
export async function terminarImportacaoHistorico() {
  await exigirSalao();
  revalidatePath("/clientes");
  revalidatePath("/clientes/sumidas");
}
