"use server";

import type { HorarioLivre } from "@/lib/carrinho-online";
import { aparelhoDoPedido, ipDoPedido } from "@/lib/aparelho";
import { conferirTurnstile } from "@/lib/turnstile";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { criarClienteSupabase } from "@/lib/supabase/server";
import { normalizarTelefone } from "@/lib/telefone-data";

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

export type Pedido = {
  slug: string;
  servicos: string[];
  profissionalId: string;
  inicio: string;
  nome: string;
  telefone: string;
  aceite: boolean;
  site: string; // campo escondido: gente não preenche, robô costuma preencher
  abertoEm: number; // quando a página foi aberta (ms); pedido rápido demais é de robô
  robo?: string; // resposta da caixinha anti-robô da Cloudflare (quando ligada)
};
export type RespostaPedido = { ok: true; pendente: boolean; token: string } | { ok: false; erro: string; horarioOcupado?: boolean };

/**
 * Grava o pedido da cliente (decisão da dona, 12/12/2026: nome e celular, sem código).
 * Só o servidor chama o banco aqui, com a chave de serviço; o banco confere tudo de novo
 * (horário livre, limites por celular e por aparelho) e grava como "online".
 */
export async function confirmarPedido(p: Pedido): Promise<RespostaPedido> {
  if (!p || typeof p !== "object") return { ok: false, erro: "Pedido inválido. Comece de novo." };
  // Robô: preencheu o campo escondido ou mandou rápido demais. Responde como erro comum, sem dar pista.
  if (p.site || typeof p.abertoEm !== "number" || Date.now() - p.abertoEm < 4000)
    return { ok: false, erro: "Não foi possível enviar. Confira os dados e tente de novo." };
  if (!p.aceite) return { ok: false, erro: "Para continuar, marque que leu o aviso de privacidade." };
  // Caixinha anti-robô (Cloudflare Turnstile), quando o sistema tem as chaves.
  if (!(await conferirTurnstile(p.robo, await ipDoPedido())))
    return { ok: false, erro: "Não conseguimos confirmar que você não é um robô. Espere a caixinha ficar verde e tente de novo." };
  const nome = typeof p.nome === "string" ? p.nome.trim().replace(/\s+/g, " ") : "";
  if (nome.length < 2 || nome.length > 120) return { ok: false, erro: "Informe seu nome." };
  const telefone = typeof p.telefone === "string" ? normalizarTelefone(p.telefone) : null;
  if (!telefone) return { ok: false, erro: "Informe o celular com DDD (ex.: 11 98888-7777)." };
  if (typeof p.slug !== "string" || p.slug.length > 60) return { ok: false, erro: "Pedido inválido. Comece de novo." };
  if (!Array.isArray(p.servicos) || p.servicos.length < 1 || p.servicos.length > 10 || !p.servicos.every((x) => typeof x === "string" && UUID.test(x)))
    return { ok: false, erro: "Pedido inválido. Comece de novo." };
  if (typeof p.profissionalId !== "string" || !UUID.test(p.profissionalId) || typeof p.inicio !== "string" || Number.isNaN(Date.parse(p.inicio)))
    return { ok: false, erro: "Pedido inválido. Comece de novo." };

  const aparelho = await aparelhoDoPedido();

  const { data, error } = await criarClienteAdmin().rpc("link_agendar", {
    p_slug: p.slug,
    p_servicos: p.servicos,
    p_profissional_id: p.profissionalId,
    p_inicio: p.inicio,
    p_nome: nome,
    p_telefone: telefone,
    p_aparelho: aparelho,
  });
  if (error) {
    console.error("confirmarPedido falhou:", error.code);
    if (error.code === "23P01") return { ok: false, erro: error.message, horarioOcupado: true };
    if (error.code === "22023" || error.code === "54000") return { ok: false, erro: error.message };
    return { ok: false, erro: "Não foi possível enviar. Tente de novo." };
  }
  const r = data as { pendente?: boolean; token?: string } | null;
  return { ok: true, pendente: Boolean(r?.pendente), token: String(r?.token ?? "") };
}
