"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { TipoProfissional } from "@/lib/profissionais";
import { reaisParaCentavos } from "@/lib/dinheiro";
import { exigirSalao } from "@/lib/sessao";

export type EstadoProfissional = { erro?: string; ok?: string; valores?: Record<string, string> } | undefined;

const texto = (f: FormData, c: string) => String(f.get(c) ?? "").trim();
const TIPOS: TipoProfissional[] = ["profissional", "assistente"];

export async function salvarProfissional(_: EstadoProfissional, form: FormData): Promise<EstadoProfissional> {
  const r = await salvarInterno(form);
  // Em caso de erro, devolve o que foi digitado para o formulário não perder nada.
  if (!r?.erro) return r;
  return { ...r, valores: { nome: texto(form, "nome"), tipo: texto(form, "tipo"), user_id: texto(form, "user_id") } };
}

async function salvarInterno(form: FormData): Promise<EstadoProfissional> {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return { erro: "Só o gestor pode cadastrar e alterar quem atende." };

  const id = texto(form, "id");
  const nome = texto(form, "nome");
  const tipo = texto(form, "tipo") as TipoProfissional;
  const userId = texto(form, "user_id") || null;

  if (nome.length < 2 || nome.length > 80) return { erro: "O nome deve ter entre 2 e 80 letras." };
  if (!TIPOS.includes(tipo)) return { erro: "Escolha Profissional ou Assistente." };

  const dados = { nome, tipo, user_id: userId };
  const { error } = id
    ? await ctx.supabase.from("profissionais").update(dados).eq("id", id)
    : await ctx.supabase.from("profissionais").insert({ ...dados, salao_id: ctx.salao.salaoId });

  if (error) {
    if (error.code === "23505")
      return {
        erro: error.message.includes("usuario")
          ? "Essa pessoa da equipe já está ligada a outro cadastro."
          : "Já existe alguém cadastrado com esse nome.",
      };
    if (error.code === "23514") return { erro: "Só é possível ligar a alguém da equipe deste salão." };
    console.error("salvarProfissional falhou:", error.code);
    return { erro: "Não foi possível salvar. Tente de novo." };
  }

  revalidatePath("/profissionais");
  revalidatePath("/painel");
  if (id) redirect("/profissionais");
  return { ok: `${nome} cadastrado(a) como ${tipo === "assistente" ? "assistente" : "profissional"}.` };
}

export async function alternarProfissional(form: FormData) {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return;
  const { error } = await ctx.supabase
    .from("profissionais")
    .update({ ativo: form.get("ativo") === "true" })
    .eq("id", texto(form, "id"));
  if (error) console.error("alternarProfissional falhou:", error.code);
  revalidatePath("/profissionais");
}

/** Sobe ou desce um profissional na lista (e na agenda). Só o gestor; o banco confere de novo. */
export async function moverProfissional(form: FormData) {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return;
  const { error } = await ctx.supabase.rpc("mover_profissional", {
    p_profissional_id: texto(form, "id"),
    p_para_cima: form.get("direcao") === "cima",
  });
  if (error) console.error("moverProfissional falhou:", error.code);
  revalidatePath("/profissionais");
  revalidatePath("/agenda");
}

/** O gestor escolhe quais profissionais a assistente ajuda (a assistente vê a agenda delas). */
export async function salvarAjudaAssistente(_: EstadoProfissional, form: FormData): Promise<EstadoProfissional> {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return { erro: "Só o gestor escolhe quem a assistente ajuda." };
  const assistenteId = texto(form, "assistente_id");
  const escolhidas = form.getAll("profissional_id").map(String);
  const { error } = await ctx.supabase.rpc("definir_ajuda_assistente", {
    p_assistente_id: assistenteId,
    p_profissionais: escolhidas,
  });
  if (error) {
    if (error.code === "42501" || error.code === "22023") return { erro: error.message };
    console.error("salvarAjudaAssistente falhou:", error.code);
    return { erro: "Não foi possível salvar. Tente de novo." };
  }
  revalidatePath(`/profissionais/${assistenteId}`);
  revalidatePath("/agenda");
  return {
    ok: escolhidas.length
      ? `Salvo. Ela vê a agenda de ${escolhidas.length} ${escolhidas.length === 1 ? "profissional" : "profissionais"}.`
      : "Salvo. Ela não vê a agenda de ninguém por enquanto.",
  };
}

/**
 * Agendamento online (item 3, 12/12/2026): "mostrar no link" e a lista de serviços que a profissional faz,
 * com duração e preço próprios (vazio = o do serviço). Só o gestor; o banco confere de novo.
 */
export async function salvarOnlineProfissional(_: EstadoProfissional, form: FormData): Promise<EstadoProfissional> {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return { erro: "Só o gestor escolhe os serviços de cada profissional." };
  const id = texto(form, "profissional_id");
  const marcados = [...new Set(form.getAll("servico").map(String))];
  const itens: { servico_id: string; duracao_min: number | null; preco_centavos: number | null }[] = [];
  for (const servicoId of marcados) {
    const nome = texto(form, `nome_${servicoId}`) || "um serviço";
    const durTexto = texto(form, `duracao_${servicoId}`);
    const precoTexto = texto(form, `preco_${servicoId}`);
    let duracao: number | null = null;
    if (durTexto) {
      duracao = Number(durTexto);
      if (!Number.isInteger(duracao) || duracao < 5 || duracao > 720) return { erro: `${nome}: a duração própria deve ser de 5 a 720 minutos (ou deixe vazio).` };
    }
    let preco: number | null = null;
    if (precoTexto) {
      preco = reaisParaCentavos(precoTexto);
      if (preco === null || preco > 100_000_000) return { erro: `${nome}: preço próprio inválido. Exemplos: 80 ou 80,50 (ou deixe vazio).` };
    }
    itens.push({ servico_id: servicoId, duracao_min: duracao, preco_centavos: preco });
  }

  const { error: erroLink } = await ctx.supabase
    .from("profissionais")
    .update({ mostrar_no_link: form.get("mostrar_no_link") === "on" })
    .eq("id", id);
  if (erroLink) {
    console.error("salvarOnlineProfissional (link) falhou:", erroLink.code);
    return { erro: "Não foi possível salvar. Tente de novo." };
  }
  const { error } = await ctx.supabase.rpc("salvar_servicos_profissional", { p_profissional_id: id, p_itens: itens });
  if (error) {
    if (error.code === "42501" || error.code === "22023") return { erro: error.message };
    if (error.code === "23514") return { erro: "Algum serviço ficou com duração ou preço fora do permitido. Confira." };
    console.error("salvarOnlineProfissional falhou:", error.code);
    return { erro: "Não foi possível salvar. Tente de novo." };
  }
  revalidatePath(`/profissionais/${id}`);
  return { ok: `Salvo. Faz ${itens.length} ${itens.length === 1 ? "serviço" : "serviços"}.` };
}

const TIPOS_FOTO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Foto do profissional (pedido da dona, 13/12/2026). Só o gestor. Vai para o local privado do Storage,
 * na pasta do salão; a anterior é apagada. "tirar" = remover a foto.
 */
export async function salvarFotoProfissional(form: FormData): Promise<{ erro?: string; ok?: string }> {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return { erro: "Só o gestor pode trocar a foto." };
  const id = texto(form, "id");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { erro: "Cadastro inválido." };
  const salaoId = ctx.salao.salaoId;

  const { data: atual } = await ctx.supabase.from("profissionais").select("foto_path").eq("id", id).eq("salao_id", salaoId).maybeSingle();
  if (!atual) return { erro: "Cadastro não encontrado." };
  const antiga = (atual.foto_path as string | null) ?? null;

  let nova: string | null = null;
  if (form.get("tirar") !== "sim") {
    const arquivo = form.get("foto");
    if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: "Escolha uma foto." };
    const ext = TIPOS_FOTO[arquivo.type];
    if (!ext) return { erro: "A foto precisa ser JPG, PNG ou WEBP." };
    if (arquivo.size > 1024 * 1024) return { erro: "A foto pode ter no máximo 1 MB." };
    nova = `${salaoId}/${id}-${Date.now()}.${ext}`;
    const { error } = await ctx.supabase.storage.from("fotos-profissionais").upload(nova, arquivo, { contentType: arquivo.type, upsert: false });
    if (error) {
      console.error("salvarFotoProfissional (envio) falhou:", error.name);
      return { erro: "Não foi possível enviar a foto. Tente de novo." };
    }
  }

  const { error } = await ctx.supabase.from("profissionais").update({ foto_path: nova }).eq("id", id).eq("salao_id", salaoId);
  if (error) {
    console.error("salvarFotoProfissional falhou:", error.code);
    if (nova) await ctx.supabase.storage.from("fotos-profissionais").remove([nova]);
    return { erro: "Não foi possível salvar a foto. Tente de novo." };
  }
  if (antiga && antiga !== nova) await ctx.supabase.storage.from("fotos-profissionais").remove([antiga]);

  revalidatePath(`/profissionais/${id}`);
  revalidatePath("/agenda");
  return { ok: nova ? "Foto salva." : "Foto removida." };
}
