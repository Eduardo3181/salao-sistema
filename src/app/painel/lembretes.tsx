"use client";

/**
 * Lembretes de retorno do dia na tela Início (pedido da dona, 08/12/2026).
 * Aparecem no dia escolhido (e depois, se atrasados) até alguém marcar "Já avisei".
 */
import { BellRing, Check, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Mensagem } from "@/components/ui";
import { dataBrasil } from "@/lib/lembretes";
import { marcarLembreteAvisado } from "../clientes/acoes";

export type AvisoLembrete = {
  id: string;
  clienteId: string;
  cliente: string;
  whatsapp: string | null;
  semWhatsapp: string | null; // por que não há botão (sem telefone, telefone fixo)
  recusouMensagens: boolean;
  data: string;
  nota: string | null;
  profissional: string | null;
};

export function LembretesDoDia({ lembretes, hoje }: { lembretes: AvisoLembrete[]; hoje: string }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  if (lembretes.length === 0) return null;

  return (
    <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-amber-200">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <BellRing aria-hidden className="h-5 w-5 text-amber-600" />
        {lembretes.length === 1 ? "1 cliente para avisar do retorno" : `${lembretes.length} clientes para avisar do retorno`}
      </h2>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <ul className="divide-y divide-slate-100">
        {lembretes.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <Link href={`/clientes/${l.clienteId}`} className="font-semibold text-slate-900 hover:underline">
                {l.cliente}
              </Link>
              {l.data < hoje && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">desde {dataBrasil(l.data)}</span>}
              <p className="text-sm text-slate-600">
                {l.nota ?? "Retorno"}
                {l.profissional && <span className="text-slate-500"> · lembrete de {l.profissional}</span>}
              </p>
              {l.recusouMensagens ? (
                <p className="text-xs text-slate-500">A cliente não aceita mensagens no WhatsApp.</p>
              ) : (
                l.semWhatsapp && (
                  <p className="text-xs text-amber-800">
                    {l.semWhatsapp}{" "}
                    <Link href={`/clientes/${l.clienteId}`} className="font-semibold underline">
                      Abrir ficha
                    </Link>
                  </p>
                )
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {l.whatsapp && !l.recusouMensagens && (
                <a
                  href={l.whatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50"
                >
                  <MessageCircle aria-hidden className="h-4 w-4" /> WhatsApp
                </a>
              )}
              <button
                type="button"
                disabled={enviando}
                onClick={() =>
                  iniciar(async () => {
                    setErro(null);
                    const r = await marcarLembreteAvisado(l.id, l.clienteId);
                    if (!r.ok) return setErro(r.erro);
                    router.refresh();
                  })
                }
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Check aria-hidden className="h-4 w-4" /> Já avisei
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
