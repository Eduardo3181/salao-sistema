"use server";

import { revalidatePath } from "next/cache";
import { LIMITE_LINHAS, type ClienteImportado, type ProdutoImportado, type ServicoImportado, type TipoImportacao } from "@/lib/importacao";
import { exigirSalao } from "@/lib/sessao";

export type ResultadoImportacao = { erro?: string; mensagem?: string };

const FUNCAO: Record<TipoImportacao, string> = {
  clientes: "importar_clientes",
  servicos: "importar_servicos",
  produtos: "importar_produtos",
};
const TELA: Record<TipoImportacao, string> = { clientes: "/clientes", servicos: "/servicos", produtos: "/produtos" };

/** Manda só os campos esperados (nada de "linha" ou campos extras). */
function limpar(tipo: TipoImportacao, linhas: (ClienteImportado | ServicoImportado | ProdutoImportado)[]) {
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
  tipo: TipoImportacao,
  linhas: (ClienteImportado | ServicoImportado | ProdutoImportado)[],
): Promise<ResultadoImportacao> {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) return { erro: "Só o dono pode importar planilhas." };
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
  const mensagem: Record<TipoImportacao, string> = {
    clientes: `${r.inseridas} cliente(s) importada(s). ${r.ja_existiam} já existiam e foram puladas.`,
    servicos: `${r.inseridos} serviço(s) importado(s). ${r.ja_existiam} já existiam e foram pulados. ${r.categorias_criadas} categoria(s) nova(s).`,
    produtos: `${r.inseridos} produto(s) importado(s). ${r.ja_existiam} já existiam e foram pulados.`,
  };
  return { mensagem: mensagem[tipo] };
}
