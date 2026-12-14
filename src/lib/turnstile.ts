import "server-only";

/**
 * Proteção contra robôs no agendamento online (Cloudflare Turnstile, grátis).
 * Só liga quando as duas chaves estão nas variáveis de ambiente; sem elas, o pedido segue sem a caixinha.
 */
export const turnstileLigado = () => Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY);

/** Confere com a Cloudflare se a caixinha foi resolvida por uma pessoa. Desligado = sempre aprova. */
export async function conferirTurnstile(token: unknown, ip: string | null): Promise<boolean> {
  const segredo = process.env.TURNSTILE_SECRET_KEY;
  if (!turnstileLigado() || !segredo) return true;
  if (typeof token !== "string" || token.length < 10 || token.length > 2048) return false;
  try {
    const corpo = new URLSearchParams({ secret: segredo, response: token });
    if (ip) corpo.set("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: corpo,
      signal: AbortSignal.timeout(8000),
    });
    const dados = (await r.json()) as { success?: boolean };
    return dados.success === true;
  } catch (e) {
    console.error("conferirTurnstile falhou:", e instanceof Error ? e.name : "erro");
    return false;
  }
}
