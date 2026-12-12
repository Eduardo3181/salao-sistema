"use server";

import { aparelhoDoPedido, TOKEN_LINK } from "@/lib/aparelho";
import { criarClienteAdmin } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RespostaLink = { ok: true; pendente?: boolean } | { ok: false; erro: string; horarioOcupado?: boolean };

/** Mensagem do banco que pode ir para a cliente (prazo, horário ocupado, limites); o resto vira erro comum. */
function traduzir(error: { code?: string; message: string }): RespostaLink {
  console.error("link pessoal falhou:", error.code);
  if (error.code === "23P01") return { ok: false, erro: error.message, horarioOcupado: true };
  if (error.code === "22023" || error.code === "54000") return { ok: false, erro: error.message };
  return { ok: false, erro: "Não foi possível concluir. Tente de novo." };
}

/** A cliente desmarca pelo link pessoal. O banco confere o prazo do salão (seção 11, teste 9). */
export async function desmarcarHorario(token: string): Promise<RespostaLink> {
  if (typeof token !== "string" || !TOKEN_LINK.test(token)) return { ok: false, erro: "Este link não vale mais. Fale com o salão." };
  const { error } = await criarClienteAdmin().rpc("link_cancelar", { p_token: token, p_aparelho: await aparelhoDoPedido() });
  return error ? traduzir(error) : { ok: true };
}

/** A cliente remarca pelo link pessoal: mesmos serviços, novo dia/horário (e profissional, se quiser). */
export async function remarcarHorario(token: string, profissionalId: string, inicio: string): Promise<RespostaLink> {
  if (typeof token !== "string" || !TOKEN_LINK.test(token)) return { ok: false, erro: "Este link não vale mais. Fale com o salão." };
  if (typeof profissionalId !== "string" || !UUID.test(profissionalId) || typeof inicio !== "string" || Number.isNaN(Date.parse(inicio)))
    return { ok: false, erro: "Pedido inválido. Comece de novo." };
  const { data, error } = await criarClienteAdmin().rpc("link_remarcar", {
    p_token: token,
    p_profissional_id: profissionalId,
    p_inicio: inicio,
    p_aparelho: await aparelhoDoPedido(),
  });
  if (error) return traduzir(error);
  return { ok: true, pendente: Boolean((data as { pendente?: boolean } | null)?.pendente) };
}
