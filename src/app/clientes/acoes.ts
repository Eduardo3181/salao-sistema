"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { buscarConfiguracao, podeEditarClientes } from "@/lib/clientes";
import { liberarComissaoDaDivida } from "@/lib/comissoes-servidor";
import { reaisParaCentavos } from "@/lib/dinheiro";
import { exigirSalao } from "@/lib/sessao";
import { hojeEmBrasilia, normalizarTelefone, validarNascimento } from "@/lib/telefone-data";

export type EstadoCliente = { erro?: string; ok?: string; valores?: Record<string, string> } | undefined;

const texto = (f: FormData, c: string) => String(f.get(c) ?? "").trim();

async function exigirPermissao() {
  const ctx = await exigirSalao();
  const config = await buscarConfiguracao(ctx.supabase, ctx.salao.salaoId);
  return podeEditarClientes(ctx.salao.perfil, config.profissionaisEditamClientes) ? ctx : null;
}

export async function salvarCliente(_: EstadoCliente, form: FormData): Promise<EstadoCliente> {
  const r = await salvarInterno(form);
  if (!r?.erro) return r;
  // Em caso de erro, devolve o que foi digitado para o formulário não perder nada.
  const valores = Object.fromEntries(
    ["nome", "telefone", "nascimento"].map((c) => [c, String(form.get(c) ?? "")]),
  );
  return { ...r, valores };
}

async function salvarInterno(form: FormData): Promise<EstadoCliente> {
  const ctx = await exigirPermissao();
  if (!ctx) return { erro: "Você não tem permissão para cadastrar ou alterar clientes." };

  const id = texto(form, "id");
  const nome = texto(form, "nome");
  const temTelefone = form.has("telefone");
  const telefone = temTelefone ? normalizarTelefone(texto(form, "telefone")) : "";
  const nascimento = validarNascimento(texto(form, "nascimento"), hojeEmBrasilia());

  if (nome.length < 2 || nome.length > 120) return { erro: "O nome deve ter entre 2 e 120 letras." };
  if (telefone === null) return { erro: "Telefone inválido. Use o DDD, por exemplo: (11) 98765-4321." };
  if (nascimento === null) return { erro: "Data de nascimento inválida." };

  const dados = {
    nome,
    ...(temTelefone ? { telefone: telefone || null } : {}),
    nascimento: nascimento || null,
  };

  const { error } = id
    ? await ctx.supabase.from("clientes").update(dados).eq("id", id)
    : await ctx.supabase.from("clientes").insert({ ...dados, salao_id: ctx.salao.salaoId });

  if (error) {
    console.error("salvarCliente falhou:", error.code); // só o código: nada de dado pessoal no registro
    return { erro: "Não foi possível salvar. Tente de novo." };
  }

  revalidatePath("/clientes");
  if (id) redirect(`/clientes/${id}?salvo=1`);
  return { ok: `${nome} cadastrada.` };
}

export async function alternarCliente(form: FormData) {
  const ctx = await exigirPermissao();
  if (!ctx) return;
  const id = texto(form, "id");
  const { error } = await ctx.supabase
    .from("clientes")
    .update({ ativo: form.get("ativo") === "true" })
    .eq("id", id);
  if (error) console.error("alternarCliente falhou:", error.code);
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
}

export async function salvarConfiguracao(form: FormData) {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return;
  const valores = {
    profissionais_editam_clientes: form.get("profissionais_editam_clientes") === "on",
    exigir_motivo_cancelamento: form.get("exigir_motivo_cancelamento") === "on",
    profissionais_alteram_preco: form.get("profissionais_alteram_preco") === "on",
    profissionais_recebem_pagamento: form.get("profissionais_recebem_pagamento") === "on",
    profissionais_veem_clientes_sumidas: form.get("profissionais_veem_clientes_sumidas") === "on",
  };
  // Atualiza se já existe; senão cria (o banco só deixa o gestor fazer as duas coisas).
  const atualizado = await ctx.supabase
    .from("configuracao_salao")
    .update(valores)
    .eq("salao_id", ctx.salao.salaoId)
    .select("salao_id");
  const { error } =
    atualizado.error || (atualizado.data ?? []).length > 0
      ? atualizado
      : await ctx.supabase
          .from("configuracao_salao")
          .insert({ salao_id: ctx.salao.salaoId, ...valores });
  if (error) console.error("salvarConfiguracao falhou:", error.code);
  revalidatePath("/configuracoes");
  revalidatePath("/clientes");
  redirect("/configuracoes?salvo=1");
}

/** Registra o aceite (ou a recusa) de mensagens no WhatsApp. Nunca apaga o histórico. */
export async function registrarAceiteWhatsapp(form: FormData) {
  const ctx = await exigirSalao();
  if (ctx.salao.perfil !== "dono" && ctx.salao.perfil !== "recepcao") return;
  const clienteId = texto(form, "cliente_id");
  const { error } = await ctx.supabase.from("consentimentos_whatsapp").insert({
    salao_id: ctx.salao.salaoId,
    cliente_id: clienteId,
    aceitou: form.get("aceitou") === "true",
  });
  if (error) console.error("registrarAceiteWhatsapp falhou:", error.code);
  revalidatePath(`/clientes/${clienteId}`);
}

export type EstadoRemocao = { erro?: string } | undefined;

/** LGPD: apaga para sempre os dados pessoais do cliente. Só o gestor (o banco confere). */
export async function removerDadosCliente(_: EstadoRemocao, form: FormData): Promise<EstadoRemocao> {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) return { erro: "Só o gestor pode apagar os dados de um cliente." };
  const id = texto(form, "id");
  if (form.get("confirmo") !== "sim") return { erro: "Marque a confirmação para continuar." };
  const { error } = await supabase.rpc("remover_dados_cliente", { p_salao_id: salao.salaoId, p_cliente_id: id });
  if (error) {
    console.error("removerDadosCliente falhou:", error.code);
    if (error.code === "42501" || error.code === "22023") return { erro: error.message };
    return { erro: "Não foi possível apagar agora. Tente de novo em instantes." };
  }
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  return undefined;
}

// ---------------------------------------------------------------------------
// Ficha da cliente (pedido da dona, 08/12/2026): anotações e crédito/débito.
// Quem pode o quê fica no banco; aqui só convertemos e devolvemos mensagens simples.
// ---------------------------------------------------------------------------
type RespostaFicha = { ok: true } | { ok: false; erro: string };
const erroFicha = (code: string | undefined, msg: string, padrao: string): { ok: false; erro: string } => ({
  ok: false,
  erro: code === "42501" || code === "22023" ? msg : padrao,
});

export async function anotarCliente(clienteId: string, textoNota: string): Promise<RespostaFicha> {
  if (!textoNota.trim()) return { ok: false, erro: "Escreva a anotação." };
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("anotar_cliente", { p_cliente_id: clienteId, p_texto: textoNota.slice(0, 2000) });
  if (error) return erroFicha(error.code, error.message, "Não foi possível salvar a anotação. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  return { ok: true };
}

export async function editarAnotacao(clienteId: string, anotacaoId: string, textoNota: string): Promise<RespostaFicha> {
  if (!textoNota.trim()) return { ok: false, erro: "Escreva a anotação." };
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("editar_anotacao_cliente", { p_anotacao_id: anotacaoId, p_texto: textoNota.slice(0, 2000) });
  if (error) return erroFicha(error.code, error.message, "Não foi possível salvar. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  return { ok: true };
}

export async function apagarAnotacao(clienteId: string, anotacaoId: string): Promise<RespostaFicha> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("apagar_anotacao_cliente", { p_anotacao_id: anotacaoId });
  if (error) return erroFicha(error.code, error.message, "Não foi possível apagar. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  return { ok: true };
}

export async function lancarSaldoCliente(
  clienteId: string,
  tipo: "credito" | "debito",
  valorTexto: string,
  descricao: string,
): Promise<RespostaFicha> {
  if (tipo !== "credito" && tipo !== "debito") return { ok: false, erro: "Escolha crédito ou débito." };
  const valor = reaisParaCentavos(valorTexto);
  if (valor === null || valor < 1 || valor > 100_000_000) return { ok: false, erro: "Valor inválido. Exemplos: 50 ou 50,90." };
  if (descricao.trim().length < 3) return { ok: false, erro: "Escreva de onde vem o valor." };
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("lancar_saldo_cliente", {
    p_cliente_id: clienteId,
    p_tipo: tipo,
    p_valor: valor,
    p_descricao: descricao.trim().slice(0, 200),
  });
  if (error) return erroFicha(error.code, error.message, "Não foi possível lançar. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  return { ok: true };
}

export async function removerSaldoCliente(clienteId: string, lancamentoId: string, motivo: string): Promise<RespostaFicha> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("remover_saldo_cliente", { p_lancamento_id: lancamentoId, p_motivo: motivo.slice(0, 200) });
  if (error) return erroFicha(error.code, error.message, "Não foi possível remover. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  return { ok: true };
}

// Dívida (decisões da dona, 08/12/2026): a cliente paga depois, pela ficha. Entra no caixa de hoje e libera a
// comissão daquela parte. Quem pode (dono e recepção) e os limites ficam no banco.
const FORMAS_DIVIDA = ["dinheiro", "pix", "debito", "credito_vista", "credito_parcelado"] as const;

export async function receberDividaCliente(
  clienteId: string,
  forma: string,
  valorTexto: string,
  parcelas: number,
  entregueTexto: string,
): Promise<{ ok: true; dados: { troco: number; falta: number } } | { ok: false; erro: string }> {
  if (!(FORMAS_DIVIDA as readonly string[]).includes(forma)) return { ok: false, erro: "Escolha como a cliente está pagando." };
  const valor = reaisParaCentavos(valorTexto);
  if (valor === null || valor < 1 || valor > 100_000_000) return { ok: false, erro: "Valor inválido. Exemplos: 50 ou 50,90." };
  const entregue = forma === "dinheiro" && entregueTexto.trim() ? reaisParaCentavos(entregueTexto) : null;
  if (forma === "dinheiro" && entregueTexto.trim() && entregue === null) return { ok: false, erro: "Valor entregue inválido." };
  if (entregue !== null && entregue < valor) return { ok: false, erro: "O valor entregue é menor que o valor a pagar." };
  if (forma === "credito_parcelado" && !(Number.isInteger(parcelas) && parcelas >= 2 && parcelas <= 24))
    return { ok: false, erro: "Escolha de 2 a 24 parcelas." };

  const { supabase, salao } = await exigirSalao();
  const { data, error } = await supabase.rpc("receber_divida_cliente", {
    p_cliente_id: clienteId,
    p_forma: forma,
    p_valor: valor,
    p_parcelas: forma === "credito_parcelado" ? parcelas : 1,
    p_recebido: entregue,
  });
  if (error) return erroFicha(error.code, error.message, "Não foi possível registrar. Tente de novo.");
  const r = data as { recebimentos: string[]; troco_centavos: number; falta_centavos: number };
  // Libera a comissão de cada parte paga. Se falhar, fica pendente e é tentada de novo depois (não desfaz o recebimento).
  for (const id of r.recebimentos ?? []) {
    const l = await liberarComissaoDaDivida(salao.salaoId, id);
    if (!l.ok) console.error("comissão da dívida ficou pendente");
  }
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath("/caixa");
  return { ok: true, dados: { troco: Number(r.troco_centavos ?? 0), falta: Number(r.falta_centavos ?? 0) } };
}

export async function desfazerRecebimentoDivida(clienteId: string, recebimentoId: string, motivo: string): Promise<RespostaFicha> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("remover_recebimento_divida", { p_pagamento_id: recebimentoId, p_motivo: motivo.slice(0, 200) });
  if (error) return erroFicha(error.code, error.message, "Não foi possível desfazer. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath("/caixa");
  return { ok: true };
}

// Lembretes de retorno (pedido da dona, 08/12/2026). Quem pode o quê fica no banco.
export async function criarLembrete(clienteId: string, data: string, nota: string): Promise<RespostaFicha> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return { ok: false, erro: "Escolha a data do lembrete." };
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("criar_lembrete_cliente", {
    p_cliente_id: clienteId,
    p_data: data,
    p_nota: nota.trim().slice(0, 200) || null,
  });
  if (error) return erroFicha(error.code, error.message, "Não foi possível criar o lembrete. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath("/painel");
  return { ok: true };
}

export async function marcarLembreteAvisado(lembreteId: string, clienteId?: string): Promise<RespostaFicha> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("marcar_lembrete_avisado", { p_lembrete_id: lembreteId });
  if (error) return erroFicha(error.code, error.message, "Não foi possível marcar. Tente de novo.");
  if (clienteId) revalidatePath(`/clientes/${clienteId}`);
  revalidatePath("/painel");
  return { ok: true };
}

export async function apagarLembrete(clienteId: string, lembreteId: string): Promise<RespostaFicha> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("apagar_lembrete_cliente", { p_lembrete_id: lembreteId });
  if (error) return erroFicha(error.code, error.message, "Não foi possível apagar. Tente de novo.");
  revalidatePath(`/clientes/${clienteId}`);
  revalidatePath("/painel");
  return { ok: true };
}
