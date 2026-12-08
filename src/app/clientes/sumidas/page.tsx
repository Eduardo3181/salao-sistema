import { MessageCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { Mensagem } from "@/components/ui";
import { buscarConfiguracao } from "@/lib/clientes";
import { formatarReais } from "@/lib/dinheiro";
import { dataBrasil } from "@/lib/lembretes";
import { exigirSalao } from "@/lib/sessao";
import { linkWhatsApp } from "@/lib/telefone-data";

export const metadata: Metadata = { title: "Clientes que sumiram | KBLO360" };

/** Prazos que a pessoa escolhe na tela (dias sem vir). */
const PRAZOS = [30, 60, 90, 180];

export default function PaginaSumidas({ searchParams }: PageProps<"/clientes/sumidas">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Sumidas searchParams={searchParams} />
    </Suspense>
  );
}

type Sumida = {
  id: string;
  nome: string;
  telefone: string | null;
  recusou_mensagens: boolean;
  ultima_visita: string;
  dias_sem_vir: number;
  visitas: number;
  gasto_medio: number | null;
  profissionais: string | null;
};

async function Sumidas({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { supabase, salao } = await exigirSalao();
  const config = await buscarConfiguracao(supabase, salao.salaoId);
  const pode = salao.perfil === "dono" || salao.perfil === "recepcao" || (salao.perfil === "profissional" && config.profissionaisVeemClientesSumidas);
  if (!pode) redirect("/painel");

  const pedido = Number(typeof sp.dias === "string" ? sp.dias : NaN);
  const dias = PRAZOS.includes(pedido) ? pedido : 60;
  const { data, error } = await supabase.rpc("clientes_sumidas", { p_salao_id: salao.salaoId, p_dias: dias });
  if (error) console.error("clientes_sumidas falhou:", error.code);
  const pessoas = (data ?? []) as Sumida[];
  const ehDono = salao.perfil === "dono";
  const primeiroNome = (n: string) => n.trim().split(/\s+/)[0];

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual={ehDono ? "/relatorios" : "/clientes"} />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-6">
        <Link href={ehDono ? "/relatorios" : "/clientes"} className="text-sm font-medium text-slate-600 hover:underline">
          ‹ Voltar para {ehDono ? "relatórios" : "clientes"}
        </Link>
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Clientes que sumiram</h1>
          <p className="text-sm text-slate-500">
            Clientes que não vêm há mais de {dias} dias e não têm horário marcado.
            {salao.perfil === "profissional" && " Aparecem só as clientes que você já atendeu."}
          </p>
        </div>

        <nav className="flex flex-wrap gap-2" aria-label="Tempo sem vir">
          {PRAZOS.map((p) => (
            <Link
              key={p}
              href={`/clientes/sumidas?dias=${p}`}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ${
                p === dias ? "bg-blue-50 text-blue-700 ring-blue-200" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"
              }`}
            >
              {p} dias
            </Link>
          ))}
        </nav>

        {error && <Mensagem tipo="erro">Não foi possível carregar a lista. Tente de novo.</Mensagem>}

        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          {pessoas.length === 0 ? (
            <p className="text-sm text-slate-600">Nenhuma cliente sumida há mais de {dias} dias.</p>
          ) : (
            <>
              <p className="mb-2 text-sm font-semibold text-slate-900">
                {pessoas.length === 1 ? "1 cliente" : `${pessoas.length} clientes`}
              </p>
              <ul className="divide-y divide-slate-100">
                {pessoas.map((p) => {
                  const base = linkWhatsApp(p.telefone);
                  const texto = `Oi, ${primeiroNome(p.nome)}! Tudo bem? Sentimos sua falta aqui no ${salao.nome}. Quer agendar um horário?`;
                  const whats = base && !p.recusou_mensagens ? `${base}?text=${encodeURIComponent(texto)}` : null;
                  return (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <Link href={`/clientes/${p.id}`} className="font-semibold text-slate-900 hover:underline">
                          {p.nome}
                        </Link>
                        <p className="text-sm text-slate-600">
                          Última visita em {dataBrasil(p.ultima_visita)} (há {p.dias_sem_vir} dias) ·{" "}
                          {p.visitas === 1 ? "1 visita" : `${p.visitas} visitas`}
                          {ehDono && p.gasto_medio !== null && ` · gasta em média ${formatarReais(Number(p.gasto_medio))}`}
                        </p>
                        {p.profissionais && <p className="text-xs text-slate-500">Atendida por {p.profissionais}</p>}
                        {p.recusou_mensagens ? (
                          <p className="text-xs text-slate-500">A cliente não aceita mensagens no WhatsApp.</p>
                        ) : (
                          !base && <p className="text-xs text-amber-800">{p.telefone ? "O telefone do cadastro não é celular." : "Sem telefone no cadastro."}</p>
                        )}
                      </div>
                      {whats && (
                        <a
                          href={whats}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50"
                        >
                          <MessageCircle aria-hidden className="h-4 w-4" /> WhatsApp
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
