import type { SupabaseClient } from "@supabase/supabase-js";

/** Local privado do Storage com as fotos dos profissionais (só a equipe do salão vê). */
export const BUCKET_FOTOS = "fotos-profissionais";

/**
 * Endereços temporários (1 hora) das fotos dos profissionais. O Storage só entrega para quem é da equipe do salão.
 * Devolve id do profissional -> endereço. Quem não tem foto não aparece.
 */
export async function enderecosDasFotos(supabase: SupabaseClient, fotos: { id: string; foto_path: string | null }[]): Promise<Map<string, string>> {
  const comFoto = fotos.filter((f): f is { id: string; foto_path: string } => Boolean(f.foto_path));
  if (comFoto.length === 0) return new Map();
  const { data, error } = await supabase.storage.from(BUCKET_FOTOS).createSignedUrls(
    comFoto.map((f) => f.foto_path),
    3600,
  );
  if (error) {
    console.error("enderecosDasFotos falhou:", error.name);
    return new Map();
  }
  const porCaminho = new Map((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl]));
  return new Map(comFoto.flatMap((f) => (porCaminho.has(f.foto_path) ? [[f.id, porCaminho.get(f.foto_path)!] as [string, string]] : [])));
}
