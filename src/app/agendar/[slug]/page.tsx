import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { ProfissionalLink, ServicoLink } from "@/lib/carrinho-online";
import { criarClienteSupabase } from "@/lib/supabase/server";
import { turnstileLigado } from "@/lib/turnstile";
import Agendar from "./agendar";

export const metadata: Metadata = { title: "Agendar horário", robots: { index: false } };

type DadosLink =
  | { situacao: "nao_encontrado" }
  | { situacao: "redirecionar"; slug_atual: string }
  | { situacao: "desligado"; nome: string; logo_path: string | null }
  | {
      situacao: "ativo";
      slug: string;
      nome: string;
      logo_path: string | null;
      mostrar_preco: boolean;
      agrupar_categoria: boolean;
      janela_max_dias: number;
      cancelamento_min_h: number;
      hoje: string;
      servicos: ServicoLink[];
      profissionais: ProfissionalLink[];
    };

/** Página pública do salão: a cliente marca sozinha (docs/agendamento-online.md). Não exige login. */
export default function PaginaAgendar({ params }: PageProps<"/agendar/[slug]">) {
  return (
    <Suspense fallback={<p className="p-6 text-center text-sm text-slate-500">Carregando...</p>}>
      <Conteudo params={params} />
    </Suspense>
  );
}

async function Conteudo({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await criarClienteSupabase();
  const { data, error } = await supabase.rpc("link_salao", { p_slug: decodeURIComponent(slug) });
  if (error) {
    console.error("link_salao falhou:", error.code);
    throw new Error("Não foi possível abrir a página. Tente de novo.");
  }
  const dados = data as DadosLink;
  if (dados.situacao === "nao_encontrado") notFound();
  if (dados.situacao === "redirecionar") redirect(`/agendar/${dados.slug_atual}`);

  const logo = dados.logo_path ? supabase.storage.from("logos").getPublicUrl(dados.logo_path).data.publicUrl : null;

  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-4">
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="h-12 w-12 shrink-0 rounded-xl object-contain ring-1 ring-slate-200" />
          )}
          <div className="min-w-0">
            <p className="break-words text-lg font-semibold text-slate-900">{dados.nome}</p>
            <p className="text-sm text-slate-500">Agendamento online</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-5">
        {dados.situacao === "desligado" ? (
          <p className="rounded-2xl bg-white p-6 text-center text-slate-700 ring-1 ring-slate-200">
            O agendamento online deste salão está fechado no momento. Fale com o salão para marcar.
          </p>
        ) : dados.servicos.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center text-slate-700 ring-1 ring-slate-200">
            Ainda não há serviços disponíveis para marcar pelo link. Fale com o salão.
          </p>
        ) : (
          <Agendar
            slug={dados.slug}
            servicos={dados.servicos}
            profissionais={dados.profissionais}
            mostrarPreco={dados.mostrar_preco}
            agruparCategoria={dados.agrupar_categoria}
            hoje={dados.hoje}
            janelaDias={dados.janela_max_dias}
            cancelamentoH={dados.cancelamento_min_h}
            nomeSalao={dados.nome}
            chaveRobo={turnstileLigado() ? (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? null) : null}
          />
        )}
      </main>
    </div>
  );
}
