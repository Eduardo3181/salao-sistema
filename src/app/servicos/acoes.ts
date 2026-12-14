"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { reaisParaCentavos } from "@/lib/dinheiro";
import { exigirSalao } from "@/lib/sessao";

export type EstadoServico = { erro?: string; ok?: string; valores?: Record<string, string> } | undefined;

const texto = (f: FormData, c: string) => String(f.get(c) ?? "").trim();

/** Só o gestor passa daqui. O banco confere de novo (RLS). */
async function exigirDono() {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return null;
  return ctx;
}

export async function criarCategoria(_: EstadoServico, form: FormData): Promise<EstadoServico> {
  const ctx = await exigirDono();
  if (!ctx) return { erro: "Só o gestor pode criar categorias." };

  const nome = texto(form, "nome");
  if (nome.length < 2 || nome.length > 60) return { erro: "O nome da categoria deve ter entre 2 e 60 letras." };

  const { error } = await ctx.supabase.from("categorias_servico").insert({ salao_id: ctx.salao.salaoId, nome });
  if (error) {
    if (error.code === "23505") return { erro: "Já existe uma categoria com esse nome." };
    console.error("criarCategoria falhou:", error.code);
    return { erro: "Não foi possível criar a categoria. Tente de novo." };
  }
  revalidatePath("/servicos");
  return { ok: `Categoria "${nome}" criada.` };
}

export async function salvarServico(_: EstadoServico, form: FormData): Promise<EstadoServico> {
  const r = await salvarServicoInterno(form);
  // Em caso de erro, devolve o que foi digitado para o formulário não perder nada.
  return r?.erro ? { ...r, valores: Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)])) } : r;
}

async function salvarServicoInterno(form: FormData): Promise<EstadoServico> {
  const ctx = await exigirDono();
  if (!ctx) return { erro: "Só o gestor pode cadastrar e alterar serviços." };

  const id = texto(form, "id");
  const nome = texto(form, "nome");
  let categoriaId = texto(form, "categoria_id");
  const duracao = Number(texto(form, "duracao_min"));
  const preco = reaisParaCentavos(texto(form, "preco"));

  if (nome.length < 2 || nome.length > 120) return { erro: "O nome do serviço deve ter entre 2 e 120 letras." };
  if (!categoriaId) return { erro: "Escolha a categoria." };
  if (!Number.isInteger(duracao) || duracao < 5 || duracao > 720)
    return { erro: "A duração deve ser em minutos, entre 5 e 720 (12 horas)." };
  if (preco === null) return { erro: "Preço inválido. Exemplos: 80 ou 80,50." };
  if (preco > 100_000_000) return { erro: "Preço alto demais." };

  // Pausa no meio do serviço (ex.: aplica a cor 30 min, pausa 35 min, depois lava e finaliza).
  const temPausa = form.get("tem_pausa") === "on";
  const esperaApos = temPausa ? Number(texto(form, "espera_apos_min")) : 0;
  const espera = temPausa ? Number(texto(form, "duracao_espera_min")) : 0;
  const preparo = Number(texto(form, "duracao_preparo_min") || "0");
  if (temPausa) {
    if (!Number.isInteger(esperaApos) || esperaApos < 5) return { erro: "Pausa: diga depois de quantos minutos ela começa (5 ou mais)." };
    if (!Number.isInteger(espera) || espera < 5 || espera > 480) return { erro: "Pausa: a duração deve ser de 5 a 480 minutos." };
    if (esperaApos + espera >= duracao)
      return { erro: `A pausa precisa terminar antes do fim do serviço (sobra a finalização). Hoje: ${esperaApos} + ${espera} min de ${duracao} min no total.` };
  }
  if (!Number.isInteger(preparo) || preparo < 0 || preparo > 120) return { erro: "Limpeza/preparo: de 0 a 120 minutos." };

  // "+ Nova categoria...": usa a que já tiver esse nome; se não existir, cria.
  if (categoriaId === "__nova__") {
    const nomeCategoria = texto(form, "nova_categoria").replace(/\s+/g, " ");
    if (nomeCategoria.length < 2 || nomeCategoria.length > 60) return { erro: "O nome da nova categoria deve ter entre 2 e 60 letras." };
    const { data: existentes } = await ctx.supabase.from("categorias_servico").select("id, nome").eq("salao_id", ctx.salao.salaoId);
    const igual = (existentes ?? []).find((c) => String(c.nome).trim().toLowerCase() === nomeCategoria.toLowerCase());
    if (igual) {
      categoriaId = igual.id as string;
    } else {
      const { data: nova, error: erroCategoria } = await ctx.supabase
        .from("categorias_servico")
        .insert({ salao_id: ctx.salao.salaoId, nome: nomeCategoria })
        .select("id")
        .single();
      if (erroCategoria || !nova) {
        console.error("salvarServico: criar categoria falhou:", erroCategoria?.code);
        return { erro: "Não foi possível criar a categoria. Tente de novo." };
      }
      categoriaId = nova.id as string;
    }
  }

  const dados = {
    nome,
    categoria_id: categoriaId,
    duracao_min: duracao,
    preco_centavos: preco,
    espera_apos_min: esperaApos,
    duracao_espera_min: espera,
    duracao_preparo_min: preparo,
    mostrar_no_link: form.get("mostrar_no_link") === "on",
  };
  const { error } = id
    ? await ctx.supabase.from("servicos").update(dados).eq("id", id)
    : await ctx.supabase.from("servicos").insert({ ...dados, salao_id: ctx.salao.salaoId });

  if (error) {
    if (error.code === "23505") return { erro: "Já existe um serviço com esse nome." };
    console.error("salvarServico falhou:", error.code);
    return { erro: "Não foi possível salvar. Tente de novo." };
  }
  revalidatePath("/servicos");
  redirect("/servicos");
}

export async function alternarServico(form: FormData) {
  const ctx = await exigirDono();
  if (!ctx) return;
  const { error } = await ctx.supabase
    .from("servicos")
    .update({ ativo: form.get("ativo") === "true" })
    .eq("id", texto(form, "id"));
  if (error) console.error("alternarServico falhou:", error.code);
  revalidatePath("/servicos");
}

export async function alternarCategoria(form: FormData) {
  const ctx = await exigirDono();
  if (!ctx) return;
  const { error } = await ctx.supabase
    .from("categorias_servico")
    .update({ ativo: form.get("ativo") === "true" })
    .eq("id", texto(form, "id"));
  if (error) console.error("alternarCategoria falhou:", error.code);
  revalidatePath("/servicos");
}

/** Exclui categoria vazia (pedido da dona, 13/12/2026). O banco confere que é o gestor e que não há serviço nela. */
export async function excluirCategoria(id: string): Promise<{ erro?: string }> {
  const ctx = await exigirDono();
  if (!ctx) return { erro: "Só o gestor pode excluir categorias." };
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return { erro: "Categoria inválida." };
  const { error } = await ctx.supabase.rpc("excluir_categoria", { p_categoria_id: id });
  if (error) {
    console.error("excluirCategoria falhou:", error.code);
    return { erro: error.code === "23503" || error.code === "42501" ? error.message : "Não foi possível excluir. Tente de novo." };
  }
  revalidatePath("/servicos");
  return {};
}
