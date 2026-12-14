import "server-only";

import { createHash } from "node:crypto";
import { headers } from "next/headers";

/**
 * "Aparelho" de quem fez o pedido pelo link: endereço de internet + navegador, só como resumo (hash).
 * Serve para os limites contra abuso e para registrar de onde veio cada ação. O banco faz outro hash por cima.
 */
export async function aparelhoDoPedido(): Promise<string> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "sem-ip";
  return createHash("sha256").update(`${ip}|${h.get("user-agent") ?? ""}`).digest("hex");
}

/** Endereço de internet de quem fez o pedido (para a conferência anti-robô). */
export async function ipDoPedido(): Promise<string | null> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || null;
}

/** Código do link pessoal da cliente: 64 letras/números (0-9, a-f). */
export const TOKEN_LINK = /^[0-9a-f]{64}$/;
