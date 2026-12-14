"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { buscarMeuSalao, NOME_PERFIL, type Perfil } from "@/lib/salao";
import { gerarSenhaProvisoria } from "@/lib/senha";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { usuarioLogado } from "@/lib/supabase/server";

export type EstadoConvite =
  | {
      erro?: string;
      sucesso?: { nome: string; email: string; perfil: string; senha: string | null };
      valores?: { nome: string; email: string; perfil: string };
    }
  | undefined;

const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PERFIS_PERMITIDOS: Perfil[] = ["recepcao", "profissional", "assistente"];

/** Confere que quem está pedindo é dono do salão. */
async function exigirDono() {
  const { supabase, userId } = await usuarioLogado();
  if (!userId) redirect("/auth/sair");
  const salao = await buscarMeuSalao(supabase, userId);
  if (!salao || salao.perfil !== "dono") return null;
  return { supabase, userId, salao };
}

export async function adicionarPessoa(_: EstadoConvite, form: FormData): Promise<EstadoConvite> {
  const r = await adicionarPessoaInterno(form);
  // Em caso de erro, devolve o que foi digitado para o formulário não perder nada.
  if (!r?.erro) return r;
  const valores = { nome: String(form.get("nome") ?? ""), email: String(form.get("email") ?? ""), perfil: String(form.get("perfil") ?? "") };
  return { ...r, valores };
}

async function adicionarPessoaInterno(form: FormData): Promise<EstadoConvite> {
  const ctx = await exigirDono();
  if (!ctx) return { erro: "Só o gestor do salão pode adicionar pessoas." };

  const nome = String(form.get("nome") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const perfil = String(form.get("perfil") ?? "") as Perfil;

  if (nome.length < 2 || nome.length > 120) return { erro: "Digite o nome da pessoa (2 a 120 letras)." };
  if (!EMAIL_VALIDO.test(email)) return { erro: "Digite um e-mail válido." };
  if (!PERFIS_PERMITIDOS.includes(perfil)) return { erro: "Escolha o perfil: Recepção, Profissional ou Assistente." };

  const admin = criarClienteAdmin();

  // A pessoa já tem conta no sistema? Então só liga ao salão, sem senha nova.
  const { data: idExistente, error: erroBusca } = await admin.rpc("id_usuario_por_email", { p_email: email });
  if (erroBusca) {
    console.error("adicionarPessoa: busca falhou", erroBusca.code);
    return { erro: "Não foi possível adicionar agora. Tente de novo." };
  }

  let userId = idExistente as string | null;
  let senha: string | null = null;
  let contaCriadaAgora = false;

  if (!userId) {
    senha = gerarSenhaProvisoria();
    const { data, error } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true });
    if (error || !data.user) {
      console.error("adicionarPessoa: criar conta falhou", error?.code);
      return { erro: "Não foi possível criar o acesso. Confira o e-mail e tente de novo." };
    }
    userId = data.user.id;
    contaCriadaAgora = true;
  }

  // A ligação ao salão é feita COMO O DONO: o banco confere a permissão e registra na auditoria.
  const { error: erroLigar } = await ctx.supabase.rpc("adicionar_membro", {
    p_salao_id: ctx.salao.salaoId,
    p_user_id: userId,
    p_perfil: perfil,
    p_nome: nome,
    p_senha_provisoria: contaCriadaAgora,
  });

  if (erroLigar) {
    if (contaCriadaAgora) await admin.auth.admin.deleteUser(userId); // desfaz a conta criada
    if (erroLigar.code === "23505") return { erro: "Esta pessoa já faz parte da equipe." };
    console.error("adicionarPessoa: ligar ao salão falhou", erroLigar.code);
    return { erro: "Não foi possível adicionar agora. Tente de novo." };
  }

  revalidatePath("/painel");
  return { sucesso: { nome, email, perfil: NOME_PERFIL[perfil], senha } };
}

export async function mudarAcesso(form: FormData) {
  const ctx = await exigirDono();
  if (!ctx) return;
  const membroId = String(form.get("membro_id") ?? "");
  const ativo = form.get("ativo") === "true";

  const { error } = await ctx.supabase.rpc("definir_acesso_membro", { p_membro_id: membroId, p_ativo: ativo });
  if (error) console.error("mudarAcesso falhou", error.code);
  revalidatePath("/painel");
}

export type EstadoRemoverPessoa = { erro?: string } | undefined;

/**
 * LGPD: apaga de vez o acesso de quem saiu (só de quem já está sem acesso).
 * O banco confere que é o gestor e tira a pessoa do salão; depois, se ela não estiver em outro salão,
 * a conta de login (e-mail e senha) é apagada. O nome continua só em comissões, vales e comprovantes.
 */
export async function removerPessoa(_: EstadoRemoverPessoa, form: FormData): Promise<EstadoRemoverPessoa> {
  const ctx = await exigirDono();
  if (!ctx) return { erro: "Só o gestor do salão pode apagar o acesso de alguém." };
  if (form.get("confirmo") !== "sim") return { erro: "Marque a confirmação para continuar." };
  const membroId = String(form.get("membro_id") ?? "");

  const { data, error } = await ctx.supabase.rpc("remover_membro", { p_membro_id: membroId });
  if (error) {
    console.error("removerPessoa falhou", error.code);
    if (error.code === "42501" || error.code === "22023") return { erro: error.message };
    return { erro: "Não foi possível apagar agora. Tente de novo em instantes." };
  }

  const r = data as { user_id: string; em_outro_salao: boolean };
  if (!r.em_outro_salao) {
    const { error: erroConta } = await criarClienteAdmin().auth.admin.deleteUser(r.user_id);
    if (erroConta) {
      console.error("removerPessoa: apagar conta falhou", erroConta.code);
      revalidatePath("/painel");
      return { erro: "A pessoa saiu da equipe, mas a conta de login não foi apagada. Avise o suporte para concluir." };
    }
  }
  revalidatePath("/painel");
  return undefined;
}
