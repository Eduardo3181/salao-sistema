"use server";

import { headers } from "next/headers";
import { criarClienteSupabase } from "@/lib/supabase/server";

export type EstadoEsqueci = { erro?: string; enviado?: string; email?: string } | undefined;

const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Pede o link para criar uma senha nova.
 * A resposta é sempre a mesma, exista ou não conta com o e-mail: assim ninguém usa esta tela
 * para descobrir quem tem conta no sistema.
 */
export async function pedirNovaSenha(_: EstadoEsqueci, form: FormData): Promise<EstadoEsqueci> {
  const valor = form.get("email");
  const email = typeof valor === "string" ? valor.trim().toLowerCase() : "";
  if (!EMAIL_VALIDO.test(email)) return { erro: "Digite um e-mail válido.", email };

  const origem = (await headers()).get("origin") ?? "";
  const supabase = await criarClienteSupabase();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origem}/auth/confirmar?next=/redefinir-senha`,
  });
  if (error) {
    const m = `${error.code ?? ""} ${error.message}`.toLowerCase();
    if (m.includes("rate") || m.includes("too many") || m.includes("security purposes"))
      return { erro: "Muitos pedidos seguidos. Espere alguns minutos e tente de novo.", email };
    // Outros erros não são mostrados (para não revelar se a conta existe); só o código técnico vai para o registro.
    console.error("pedirNovaSenha falhou:", error.code);
  }
  return { enviado: email };
}
