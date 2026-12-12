import type { Metadata } from "next";
import { CalendarClock, Clock, UserRound } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { horaBrasilia } from "@/lib/carrinho-online";
import { formatarReais } from "@/lib/dinheiro";
import { buscarMeuHorario, type MeuHorario } from "@/lib/meu-horario";
import { nomeDiaSemana } from "@/lib/recorrencia";
import { criarClienteSupabase } from "@/lib/supabase/server";
import Desmarcar from "./desmarcar";

// O endereço tem o código secreto da cliente: não vai para buscadores nem para outros sites.
export const metadata: Metadata = { title: "Meu horário", robots: { index: false, follow: false }, referrer: "no-referrer" };

const cartao = "rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200";

/** Dia (AAAA-MM-DD) no horário de Brasília. */
const diaBrasilia = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const dataExtenso = (iso: string) => {
  const d = diaBrasilia(iso);
  return `${nomeDiaSemana(d)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

const ESTADOS: Record<MeuHorario["estado"], { texto: string; cor: string }> = {
  agendado: { texto: "Agendado", cor: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  confirmado: { texto: "Confirmado", cor: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  chegou: { texto: "Em atendimento", cor: "bg-blue-50 text-blue-800 ring-blue-200" },
  concluido: { texto: "Atendido", cor: "bg-slate-100 text-slate-700 ring-slate-200" },
  faltou: { texto: "Não compareceu", cor: "bg-slate-100 text-slate-700 ring-slate-200" },
  cancelado: { texto: "Desmarcado", cor: "bg-red-50 text-red-800 ring-red-200" },
};

/** Link pessoal da cliente: ver, desmarcar e remarcar dentro do prazo (docs/agendamento-online.md, item 7). Sem login. */
export default function PaginaMeuHorario({ params }: PageProps<"/meu-horario/[token]">) {
  return (
    <Suspense fallback={<p className="p-6 text-center text-sm text-slate-500">Carregando...</p>}>
      <Conteudo params={params} />
    </Suspense>
  );
}

async function Conteudo({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await buscarMeuHorario(token);
  if (!h)
    return (
      <div className="min-h-dvh bg-slate-50 px-4 py-10">
        <p className="mx-auto max-w-md rounded-2xl bg-white p-6 text-center text-slate-700 ring-1 ring-slate-200">
          Este link não vale mais (ele vence um dia depois do horário) ou está incompleto. Se precisar, fale com o salão.
        </p>
      </div>
    );

  const supabase = await criarClienteSupabase();
  const logo = h.logo_path ? supabase.storage.from("logos").getPublicUrl(h.logo_path).data.publicUrl : null;
  const estado = h.pendente && h.estado === "agendado" ? { texto: "Aguardando o salão confirmar", cor: "bg-amber-50 text-amber-900 ring-amber-200" } : ESTADOS[h.estado];
  const ativo = h.estado === "agendado" || h.estado === "confirmado";
  const profissionais = [...new Set(h.itens.map((i) => i.profissional))];
  const prazoTexto = `${h.cancelamento_min_h} ${h.cancelamento_min_h === 1 ? "hora" : "horas"}`;

  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-4">
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-12 w-12 shrink-0 rounded-xl object-contain ring-1 ring-slate-200" />
          )}
          <div className="min-w-0">
            <p className="break-words text-lg font-semibold text-slate-900">{h.salao}</p>
            <p className="text-sm text-slate-500">Meu horário</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-5">
        <section className={`${cartao} space-y-3`}>
          <span className={`inline-block rounded-full px-3 py-1 text-sm font-medium ring-1 ${estado.cor}`}>{estado.texto}</span>
          <ul className="space-y-1">
            {h.itens.map((i) => (
              <li key={`${i.servico_id}-${i.inicio}`} className="break-words font-medium text-slate-900">
                {i.servico}
              </li>
            ))}
          </ul>
          <div className="space-y-1 border-t border-slate-100 pt-3 text-sm text-slate-700">
            <p className="flex items-center gap-2">
              <UserRound aria-hidden className="h-4 w-4 shrink-0 text-slate-500" /> {profissionais.join(", ")}
            </p>
            <p className="flex items-center gap-2">
              <Clock aria-hidden className="h-4 w-4 shrink-0 text-slate-500" />
              {dataExtenso(h.inicio)} às {horaBrasilia(h.inicio)} (até {horaBrasilia(h.fim)})
            </p>
          </div>
          {h.mostrar_preco && h.total_centavos !== null && (
            <p className="flex justify-between border-t border-slate-100 pt-3 font-semibold text-slate-900">
              <span>Total</span>
              <span>{formatarReais(h.total_centavos)}</span>
            </p>
          )}
        </section>

        {ativo && h.pode_alterar && (
          <section className={`${cartao} space-y-3`}>
            <p className="text-sm text-slate-700">
              Você pode desmarcar ou remarcar por aqui até {dataExtenso(h.limite)} às {horaBrasilia(h.limite)} ({prazoTexto} antes).
            </p>
            {h.link_ativo && (
              <Link
                href={`/meu-horario/${token}/remarcar`}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3.5 text-base font-semibold text-white hover:bg-blue-700"
              >
                <CalendarClock aria-hidden className="h-5 w-5" /> Remarcar
              </Link>
            )}
            <Desmarcar token={token} />
          </section>
        )}
        {ativo && !h.pode_alterar && (
          <p className={`${cartao} text-sm text-slate-700`}>
            O prazo para desmarcar ou remarcar por aqui terminou ({prazoTexto} antes do horário). Se precisar, fale com o salão.
          </p>
        )}
        {h.estado === "cancelado" && h.slug && h.link_ativo && (
          <Link href={`/agendar/${h.slug}`} className="block text-center text-sm font-medium text-blue-700 hover:underline">
            Marcar um novo horário
          </Link>
        )}
        <p className="text-center text-xs text-slate-500">Este link é só seu. Não compartilhe com outras pessoas.</p>
      </main>
    </div>
  );
}
