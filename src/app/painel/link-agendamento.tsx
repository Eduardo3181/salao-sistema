"use client";

import { CalendarCheck, Copy, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

/**
 * Atalho para o link de agendamento online no alto da tela Início (pedido da dona, 13/12/2026):
 * mostra que o link existe e deixa copiar com um toque para mandar às clientes.
 */
export function LinkAgendamento({ url, ativo, podeConfigurar }: { url: string | null; ativo: boolean; podeConfigurar: boolean }) {
  const [copiado, setCopiado] = useState(false);

  if (!url || !ativo) {
    if (!podeConfigurar) return null;
    return (
      <Link
        href="/configuracoes/link"
        className="flex items-center gap-3 rounded-2xl bg-violet-50 px-5 py-4 text-violet-950 shadow-sm ring-1 ring-violet-200 hover:bg-violet-100"
      >
        <CalendarCheck aria-hidden className="h-5 w-5 shrink-0 text-violet-700" />
        <span className="flex-1 text-sm">
          <strong>{url ? "O seu link de agendamento online está desligado." : "Crie o seu link de agendamento online."}</strong>{" "}
          As clientes marcam sozinhas, a qualquer hora.
        </span>
        <span className="text-sm font-semibold text-violet-700">{url ? "Ligar" : "Criar"}</span>
      </Link>
    );
  }

  return (
    <section className="rounded-2xl bg-violet-50 px-5 py-4 text-violet-950 shadow-sm ring-1 ring-violet-200">
      <div className="flex items-start gap-3">
        <CalendarCheck aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-violet-700" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Link de agendamento online</p>
          <p className="mt-0.5 break-all text-sm text-violet-900">{url}</p>
          <p className="mt-1 text-xs text-violet-800">Mande para as clientes ou coloque no Instagram, no WhatsApp e no Google.</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-8">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopiado(true);
              setTimeout(() => setCopiado(false), 2500);
            } catch {
              setCopiado(false);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-800"
        >
          <Copy aria-hidden className="h-4 w-4" /> {copiado ? "Link copiado!" : "Copiar link"}
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-violet-800 ring-1 ring-violet-300 hover:bg-violet-100"
        >
          <ExternalLink aria-hidden className="h-4 w-4" /> Abrir
        </a>
        {podeConfigurar && (
          <Link href="/configuracoes/link" className="inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold text-violet-800 hover:underline">
            Configurar
          </Link>
        )}
      </div>
    </section>
  );
}
