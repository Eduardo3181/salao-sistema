import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Verdadeiro quando a pessoa entrou pelo link de "Esqueci minha senha" (e não com a senha).
 * Só nesse caso a tela de nova senha é liberada sem pedir a senha atual.
 * Quem entrou normalmente troca a senha em "Minha senha", que pede a senha atual.
 */
export async function entrouPeloLink(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase.auth.getClaims();
  const amr = (data?.claims?.amr ?? []) as { method?: string; timestamp?: number }[];
  const agora = Math.floor(Date.now() / 1000);
  // Vale por 1 hora depois de abrir o link.
  return amr.some((m) => (m.method === "recovery" || m.method === "otp") && typeof m.timestamp === "number" && agora - m.timestamp < 3600);
}
