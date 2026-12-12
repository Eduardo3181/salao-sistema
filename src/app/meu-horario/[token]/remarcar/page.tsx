import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import Agendar from "@/app/agendar/[slug]/agendar";
import type { ProfissionalLink, ServicoLink } from "@/lib/carrinho-online";
import { buscarMeuHorario } from "@/lib/meu-horario";
import { criarClienteSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Remarcar horário", robots: { index: false, follow: false }, referrer: "no-referrer" };

type DadosAtivo = {
  situacao: "ativo";
  slug: string;
  nome: string;
  mostrar_preco: boolean;
  agrupar_categoria: boolean;
  janela_max_dias: number;
  cancelamento_min_h: number;
  hoje: string;
  servicos: ServicoLink[];
  profissionais: ProfissionalLink[];
};

/** Remarcar pelo link pessoal: mesmos serviços, a cliente escolhe profissional, dia e horário. */
export default function PaginaRemarcar({ params }: PageProps<"/meu-horario/[token]/remarcar">) {
  return (
    <Suspense fallback={<p className="p-6 text-center text-sm text-slate-500">Carregando...</p>}>
      <Conteudo params={params} />
    </Suspense>
  );
}

async function Conteudo({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await buscarMeuHorario(token);
  if (!h || !h.pode_alterar || !h.link_ativo || !h.slug) redirect(`/meu-horario/${token}`);

  const supabase = await criarClienteSupabase();
  const { data, error } = await supabase.rpc("link_salao", { p_slug: h.slug });
  if (error) {
    console.error("link_salao falhou:", error.code);
    throw new Error("Não foi possível abrir a página. Tente de novo.");
  }
  const dados = data as DadosAtivo | { situacao: "desligado" | "nao_encontrado" | "redirecionar" };
  if (dados.situacao !== "ativo") redirect(`/meu-horario/${token}`);

  // Mesmos serviços, na mesma ordem. Se algum saiu do link, a cliente fala com o salão.
  const servicos = [...new Set(h.itens.map((i) => i.servico_id))];
  const todosNoLink = servicos.every((id) => dados.servicos.some((s) => s.id === id));

  return (
    <div className="min-h-dvh bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-2xl px-4 py-4">
          <p className="break-words text-lg font-semibold text-slate-900">{dados.nome}</p>
          <p className="text-sm text-slate-500">Remarcar horário</p>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-5">
        {todosNoLink ? (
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
            remarcar={{ token, servicos }}
          />
        ) : (
          <p className="rounded-2xl bg-white p-6 text-center text-slate-700 ring-1 ring-slate-200">
            Algum serviço deste horário não está mais disponível pelo link. Para remarcar, fale com o salão.
          </p>
        )}
      </main>
    </div>
  );
}
