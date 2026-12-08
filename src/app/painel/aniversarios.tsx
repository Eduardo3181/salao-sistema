/**
 * Aniversariantes do dia na tela Início (pedido da dona, 08/12/2026): dono e recepção
 * veem quem faz aniversário hoje e podem mandar a mensagem pelo WhatsApp.
 */
import { Cake, MessageCircle } from "lucide-react";
import Link from "next/link";

export type AniversarianteDoDia = { id: string; nome: string; whatsapp: string | null; recusou: boolean; telefone: boolean };

export function AniversariantesDoDia({ pessoas }: { pessoas: AniversarianteDoDia[] }) {
  if (pessoas.length === 0) return null;
  return (
    <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-pink-200">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <Cake aria-hidden className="h-5 w-5 text-pink-600" />
        {pessoas.length === 1 ? "1 cliente faz aniversário hoje" : `${pessoas.length} clientes fazem aniversário hoje`}
      </h2>
      <ul className="divide-y divide-slate-100">
        {pessoas.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <Link href={`/clientes/${p.id}`} className="font-semibold text-slate-900 hover:underline">
                {p.nome}
              </Link>
              {p.recusou ? (
                <p className="text-xs text-slate-500">A cliente não aceita mensagens no WhatsApp.</p>
              ) : (
                !p.whatsapp && (
                  <p className="text-xs text-amber-800">
                    {p.telefone ? "O telefone do cadastro não é celular." : "Sem telefone no cadastro."}{" "}
                    <Link href={`/clientes/${p.id}`} className="font-semibold underline">
                      Abrir ficha
                    </Link>
                  </p>
                )
              )}
            </div>
            {p.whatsapp && !p.recusou && (
              <a
                href={p.whatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50"
              >
                <MessageCircle aria-hidden className="h-4 w-4" /> Enviar parabéns
              </a>
            )}
          </li>
        ))}
      </ul>
      <Link href="/aniversarios" className="block text-sm font-semibold text-blue-600 hover:underline">
        Ver aniversariantes do mês
      </Link>
    </section>
  );
}
