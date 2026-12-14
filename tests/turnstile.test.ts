/**
 * Proteção extra contra robôs no agendamento online (Cloudflare Turnstile, pedido da dona em 14/12/2026).
 * Sem as chaves, fica desligada; com as chaves, o pedido só passa se a Cloudflare confirmar.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { conferirTurnstile, turnstileLigado } = await import("@/lib/turnstile");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ligar = () => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "chave-do-site-teste");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "segredo-teste");
};
const cloudflare = (resposta: unknown, falhar = false) => {
  const f = vi.fn(async (_url: string, _op: { body: URLSearchParams }) => {
    if (falhar) throw new Error("sem internet");
    return { json: async () => resposta };
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("Caixinha anti-robô", () => {
  it("sem as chaves, fica desligada e não atrapalha o pedido", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    const f = cloudflare({ success: false });
    expect(turnstileLigado()).toBe(false);
    expect(await conferirTurnstile(undefined, null)).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("com as chaves: aprova só quando a Cloudflare confirma, mandando segredo, resposta e endereço", async () => {
    ligar();
    const f = cloudflare({ success: true });
    expect(await conferirTurnstile("resposta-valida-123", "203.0.113.5")).toBe(true);
    const corpo = f.mock.calls[0][1].body;
    expect(corpo.get("secret")).toBe("segredo-teste");
    expect(corpo.get("response")).toBe("resposta-valida-123");
    expect(corpo.get("remoteip")).toBe("203.0.113.5");
  });

  it("com as chaves: recusa resposta errada, vazia ou quando a Cloudflare não responde", async () => {
    ligar();
    cloudflare({ success: false });
    expect(await conferirTurnstile("resposta-invalida-123", null)).toBe(false);
    expect(await conferirTurnstile("", null)).toBe(false);
    expect(await conferirTurnstile(undefined, null)).toBe(false);
    cloudflare({}, true);
    expect(await conferirTurnstile("resposta-valida-123", null)).toBe(false);
  });
});
