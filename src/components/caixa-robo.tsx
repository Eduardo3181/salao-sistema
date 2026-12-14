"use client";

import Script from "next/script";
import { useEffect, useRef } from "react";

type Turnstile = {
  render: (el: HTMLElement, opcoes: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

/**
 * Caixinha "Confirme que você é humano" da Cloudflare (Turnstile). Quase sempre se resolve sozinha.
 * `versao` muda para pedir uma caixinha nova (cada resposta só vale uma vez).
 */
export function CaixaRobo({ chave, aoResolver, versao }: { chave: string; aoResolver: (token: string) => void; versao: number }) {
  const lugar = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const aoResolverRef = useRef(aoResolver);
  useEffect(() => {
    aoResolverRef.current = aoResolver;
  }, [aoResolver]);

  useEffect(() => {
    let parar = false;
    const montar = () => {
      if (parar || !lugar.current || !window.turnstile) return false;
      if (id.current) window.turnstile.remove(id.current);
      id.current = window.turnstile.render(lugar.current, {
        sitekey: chave,
        language: "pt-br",
        callback: (t: string) => aoResolverRef.current(t),
        "expired-callback": () => aoResolverRef.current(""),
        "error-callback": () => aoResolverRef.current(""),
      });
      return true;
    };
    // O script da Cloudflare pode ainda estar carregando: tenta de novo por alguns segundos.
    if (!montar()) {
      const t = setInterval(() => {
        if (montar()) clearInterval(t);
      }, 300);
      return () => {
        parar = true;
        clearInterval(t);
      };
    }
    return () => {
      parar = true;
      if (id.current && window.turnstile) window.turnstile.remove(id.current);
      id.current = null;
    };
  }, [chave, versao]);

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" />
      <div ref={lugar} className="min-h-[65px]" />
    </>
  );
}
