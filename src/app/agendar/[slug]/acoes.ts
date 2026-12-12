"use server";

import type { HorarioLivre } from "@/lib/carrinho-online";
import { criarClienteSupabase } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Horários livres para a página pública (sem login). Quem decide é o banco (link_horarios):
 * só responde com o link ligado e só com serviços e profissionais daquele salão.
 */
export async function buscarHorarios(slug: string, servicos: string[], dia: string, profissionalId: string | null): Promise<HorarioLivre[] | null> {
  if (typeof slug !== "string" || slug.length > 60) return null;
  if (!Array.isArray(servicos) || servicos.length < 1 || servicos.length > 10 || !servicos.every((s) => typeof s === "string" && UUID.test(s))) return null;
  if (typeof dia !== "string" || !DIA.test(dia)) return null;
  if (profissionalId !== null && (typeof profissionalId !== "string" || !UUID.test(profissionalId))) return null;

  const supabase = await criarClienteSupabase();
  const { data, error } = await supabase.rpc("link_horarios", {
    p_slug: slug,
    p_servicos: servicos,
    p_dia: dia,
    p_profissional_id: profissionalId,
  });
  if (error) {
    console.error("buscarHorarios falhou:", error.code);
    return null;
  }
  return ((data ?? []) as { profissional_id: string; inicio: string }[]).map((h) => ({ prof: h.profissional_id, inicio: new Date(h.inicio).toISOString() }));
}
