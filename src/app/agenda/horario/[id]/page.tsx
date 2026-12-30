import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { dataValida, minutosNoDia } from "@/lib/agenda";
import { buscarConfiguracao, podeVerClientes, podeVerTelefone } from "@/lib/clientes";
import { buscarQuemFaz, fazServico } from "@/lib/servicos";
import { exigirSalao } from "@/lib/sessao";
import { linkWhatsApp } from "@/lib/telefone-data";
import Detalhe from "./detalhe";

export const metadata: Metadata = { title: "Horário | KBLO360" };

export default function PaginaHorario({ params, searchParams }: PageProps<"/agenda/horario/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Horario params={params} searchParams={searchParams} />
    </Suspense>
  );
}

type ItemLinha = {
  id: string;
  servico_id: string;
  profissional_id: string;
  inicio: string;
  fim: string;
  preco_centavos: number;
  servicos: { nome: string } | null;
  profissionais: { nome: string } | null;
};

async function Horario({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, salao } = await exigirSalao();

  // A RLS só devolve o agendamento e os serviços que a pessoa pode ver.
  const [{ data: ag }, { data: itensR }, { data: pode }, { data: colunas }, config, { data: comanda }] = await Promise.all([
    supabase.from("agendamentos").select("id, situacao, motivo_cancelamento, cliente_id, serie_id, repeticao, origem, pedido_pendente, clientes(nome)").eq("id", id).maybeSingle(),
    supabase
      .from("agendamento_itens")
      .select("id, servico_id, profissional_id, inicio, fim, preco_centavos, servicos(nome), profissionais(nome)")
      .eq("agendamento_id", id)
      .order("inicio"),
    supabase.rpc("pode_mexer_agendamento", { p_agendamento_id: id }),
    supabase.rpc("minhas_agendas", { p_salao_id: salao.salaoId }),
    buscarConfiguracao(supabase, salao.salaoId),
    // A RLS só devolve a comanda se a pessoa puder vê-la.
    supabase.from("comandas").select("id").eq("agendamento_id", id).neq("situacao", "cancelada").maybeSingle(),
  ]);
  const itens = (itensR ?? []) as unknown as ItemLinha[];
  if (!ag || itens.length === 0) notFound();
  const quemFaz = await buscarQuemFaz(supabase, salao.salaoId, [...new Set(itens.map((i) => i.servico_id))]);

  // O agendamento pode ter sido juntado na comanda de outro agendamento da cliente no mesmo dia.
  let comandaId = comanda?.id ?? null;
  if (!comandaId) {
    const { data: juntada } = await supabase
      .from("comanda_itens")
      .select("comanda_id, comandas!inner(situacao)")
      .in("agendamento_item_id", itens.map((i) => i.id))
      .neq("comandas.situacao", "cancelada")
      .limit(1)
      .maybeSingle();
    comandaId = juntada?.comanda_id ?? null;
  }

  const dataDoItem = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
  const voltarData = typeof sp.data === "string" && dataValida(sp.data) ? sp.data : dataDoItem(itens[0].inicio);

  const cliente = (ag as unknown as { clientes: { nome: string } | null }).clientes;
  let whatsapp: string | null = null;
  if (podeVerTelefone(salao.perfil)) {
    const { data: c } = await supabase.rpc("clientes_do_salao", { p_salao_id: salao.salaoId, p_id: ag.cliente_id });
    whatsapp = linkWhatsApp(((c ?? []) as { telefone: string | null }[])[0]?.telefone);
  }

  // Repetição (pedido da dona, 08/12/2026): quantos horários desta série ainda estão marcados daqui em diante.
  let serie: { repeticao: string; proximos: number } | null = null;
  if (ag.serie_id && ag.repeticao) {
    const { data: prox } = await supabase
      .from("agendamento_itens")
      .select("agendamento_id, agendamentos!inner(serie_id, situacao)")
      .eq("salao_id", salao.salaoId)
      .eq("agendamentos.serie_id", ag.serie_id)
      .in("agendamentos.situacao", ["agendado", "confirmado"])
      .gte("inicio", itens[0].inicio);
    serie = { repeticao: ag.repeticao, proximos: new Set(((prox ?? []) as { agendamento_id: string }[]).map((x) => x.agendamento_id)).size };
  }

  const podeRemarcar = salao.perfil === "dono" || salao.perfil === "recepcao" || salao.perfil === "profissional";

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/agenda" />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-5">
        <Link href={`/agenda?data=${voltarData}`} className="text-sm font-medium text-slate-600 hover:underline">
          ‹ Voltar para a agenda
        </Link>
        <Detalhe
          agendamentoId={ag.id}
          situacao={ag.situacao}
          online={ag.origem === "online"}
          pendente={Boolean(ag.pedido_pendente)}
          serie={serie}
          motivo={ag.motivo_cancelamento}
          cliente={cliente?.nome ?? "Cliente"}
          clienteHref={podeVerClientes(salao.perfil) ? `/clientes/${ag.cliente_id}` : null}
          whatsapp={whatsapp}
          itens={itens.map((i) => {
            const data = dataDoItem(i.inicio);
            return {
              id: i.id,
              servico: i.servicos?.nome ?? "Serviço",
              profissionalId: i.profissional_id,
              podemFazer: ((colunas ?? []) as { id: string; nome: string }[]).filter((c) => fazServico(quemFaz, i.servico_id, c.id)),
              profissional: i.profissionais?.nome ?? "",
              data,
              inicio: minutosNoDia(i.inicio, data),
              duracao: Math.round((new Date(i.fim).getTime() - new Date(i.inicio).getTime()) / 60000),
              precoCentavos: Number(i.preco_centavos),
            };
          })}
          podeMexer={Boolean(pode)}
          podeRemarcar={podeRemarcar}
          podeTrocarProfissional={salao.perfil === "dono" || salao.perfil === "recepcao"}
          exigirMotivo={config.exigirMotivoCancelamento}
          voltarData={voltarData}
          comandaId={salao.perfil === "assistente" ? null : comandaId}
        />
      </main>
    </div>
  );
}
