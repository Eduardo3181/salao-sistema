"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { entrouPeloLink } from "@/lib/recuperacao";
import { criarClienteSupabase } from "@/lib/supabase/server";

export type EstadoNovaSenha = { erro?: string } | undefined;

/** Cria a senha nova depois do link de "Esqueci minha senha". Os outros aparelhos conectados saem. */
export async function definirNovaSenha(_: EstadoNovaSenha, form: FormData): Promise<EstadoNovaSenha> {
  const senha = form.get("senha");
  const confirmacao = form.get("confirmacao");
  if (typeof senha !== "string" || senha.length < 8) return { erro: "A senha precisa ter pelo menos 8 caracteres." };
  if (senha.length > 72) return { erro: "A senha pode ter no máximo 72 caracteres." };
  if (senha !== confirmacao) return { erro: "As duas senhas não são iguais." };

  const supabase = await criarClienteSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data?.user) redirect("/auth/sair");
  if (!(await entrouPeloLink(supabase))) redirect("/minha-senha");

  const { error } = await supabase.auth.updateUser({ password: senha });
  if (error) {
    console.error("definirNovaSenha falhou:", error.code);
    if (error.code === "same_password") return { erro: "A nova senha precisa ser diferente da anterior." };
    if (error.code === "weak_password") return { erro: "Senha fraca demais. Misture letras e números." };
    return { erro: "Não foi possível salvar a senha agora. Tente de novo." };
  }

  // Quem tinha senha provisória já escolheu uma senha própria.
  await supabase.rpc("concluir_troca_senha");
  // Por segurança, desconecta os outros aparelhos (quem pediu o link pode ter perdido o celular).
  await supabase.auth.signOut({ scope: "others" });
  // Entra de novo com a senha nova: o "passe" do link deixa de valer (a tela de senha nova não abre mais sem a senha atual).
  const email = data.user.email;
  if (email) {
    const { error: erroEntrar } = await supabase.auth.signInWithPassword({ email, password: senha });
    if (erroEntrar) {
      console.error("definirNovaSenha: entrar de novo falhou", erroEntrar.code);
      await supabase.auth.signOut();
      redirect("/entrar");
    }
  }
  revalidatePath("/", "layout");
  redirect("/painel");
}
