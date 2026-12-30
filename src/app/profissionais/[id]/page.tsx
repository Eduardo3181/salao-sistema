import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { CartaoAcesso } from "@/components/ui";
import { buscarProfissionais, opcoesDeVinculo } from "@/lib/profissionais";
import type { MembroEquipe } from "@/lib/salao";
import { exigirSalao } from "@/lib/sessao";
import FormProfissional from "../form-profissional";
import FormAjuda from "./form-ajuda";
import FormOnline, { type Marcacao, type ServicoOnline } from "./form-online";
import FormFoto from "./form-foto";
import { enderecosDasFotos } from "@/lib/fotos";
import { buscarCatalogo } from "@/lib/servicos";
import FormHorarios from "@/components/form-horarios";
import { resumirHorarios, type HorarioDia } from "@/lib/horarios";

export const metadata: Metadata = { title: "Editar quem atende | KBLO360" };

export default function PaginaEditarProfissional({ params }: PageProps<"/profissionais/[id]">) {
  return (
    <CartaoAcesso titulo="Editar quem atende">
      <Suspense fallback={<p className="text-sm text-slate-500">Carregando...</p>}>
        <Conteudo params={params} />
      </Suspense>
    </CartaoAcesso>
  );
}

async function Conteudo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, userId, salao, ehDono } = await exigirSalao();
  if (!ehDono) redirect("/profissionais");

  const [profissionais, equipe, horarios] = await Promise.all([
    buscarProfissionais(supabase, salao.salaoId),
    supabase.rpc("equipe_do_salao", { p_salao_id: salao.salaoId }).then((r) => (r.data ?? []) as MembroEquipe[]),
    supabase
      .from("horarios_funcionamento")
      .select("dia_semana, abre, fecha, almoco_inicio, almoco_fim")
      .eq("salao_id", salao.salaoId)
      .eq("profissional_id", id)
      .then((r) => (r.data ?? []) as HorarioDia[]),
  ]);
  const profissional = profissionais.find((p) => p.id === id);
  if (!profissional) notFound();
  const { data: foto } = await supabase.from("profissionais").select("id, foto_path").eq("id", id).maybeSingle();
  const fotoUrl = foto ? ((await enderecosDasFotos(supabase, [foto as { id: string; foto_path: string | null }])).get(id) ?? null) : null;

  const ehAssistente = profissional.tipo === "assistente";
  const marcadas = ehAssistente
    ? await supabase
        .from("assistentes_profissionais")
        .select("profissional_id")
        .eq("salao_id", salao.salaoId)
        .eq("assistente_id", id)
        .then((r) => ((r.data ?? []) as { profissional_id: string }[]).map((x) => x.profissional_id))
    : [];
  const online = ehAssistente
    ? { mostrar: false, servicos: [] as ServicoOnline[], marcacoes: [] as Marcacao[] }
    : await Promise.all([
        buscarCatalogo(supabase, salao.salaoId),
        supabase.from("profissional_servicos").select("servico_id, duracao_min, preco_centavos").eq("salao_id", salao.salaoId).eq("profissional_id", id),
        supabase.from("profissionais").select("mostrar_no_link").eq("id", id).maybeSingle(),
      ]).then(([cat, marc, prof]) => {
        const nomeCat = new Map(cat.categorias.map((c) => [c.id, c.nome]));
        return {
          mostrar: Boolean(prof.data?.mostrar_no_link ?? true),
          servicos: cat.servicos
            .map((s) => ({ id: s.id, nome: s.nome, categoria: nomeCat.get(s.categoria_id) ?? "Outros", duracao_min: s.duracao_min, preco_centavos: s.preco_centavos, ativo: s.ativo }))
            .sort((a, b) => a.categoria.localeCompare(b.categoria, "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR")),
          marcacoes: (marc.data ?? []) as Marcacao[],
        };
      });
  // Ativas aparecem para escolher; uma inativa já marcada continua na lista para poder ser desmarcada.
  const paraEscolher = profissionais.filter((p) => p.tipo === "profissional" && (p.ativo || marcadas.includes(p.id)));

  return (
    <div className="space-y-8">
      <FormProfissional profissional={profissional} vinculos={opcoesDeVinculo(equipe, profissionais, userId, id)} />
      <div className="border-t border-slate-200 pt-6">
        <h2 className="mb-4 font-semibold text-slate-900">Foto</h2>
        <FormFoto profissionalId={id} nome={profissional.nome} fotoUrl={fotoUrl} />
      </div>
      {ehAssistente && (
        <div className="border-t border-slate-200 pt-6">
          <h2 className="font-semibold text-slate-900">Quem ela ajuda</h2>
          <p className="mt-1 mb-4 text-sm text-slate-500">
            Vê no app só a agenda dos profissionais marcados, sem telefone nem ficha das clientes, e não altera nada.
            {profissional.user_id ? "" : " Para entrar no app, ela precisa ter acesso (perfil Assistente na Equipe) e estar ligada a este cadastro acima."}
          </p>
          <FormAjuda assistenteId={id} profissionais={paraEscolher} marcadas={marcadas} />
        </div>
      )}
      {!ehAssistente && (
        <div className="border-t border-slate-200 pt-6">
          <h2 className="font-semibold text-slate-900">Serviços que faz e agendamento online</h2>
          <p className="mt-1 mb-4 text-sm text-slate-500">
            Marque os serviços que este profissional faz. Vale na agenda da equipe e no link: ele só aparece para os serviços marcados. Serviço que ninguém marcou fica liberado para todos na agenda da equipe.
          </p>
          <FormOnline profissionalId={id} mostrarNoLink={online.mostrar} servicos={online.servicos} marcacoes={online.marcacoes} />
        </div>
      )}
      <div className="border-t border-slate-200 pt-6">
        <h2 className="font-semibold text-slate-900">Horário de trabalho</h2>
        <p className="mt-1 mb-4 text-sm text-slate-500">
          {horarios.length ? resumirHorarios(horarios) : "Segue o horário do salão."} Folgas e saídas pontuais vão como bloqueio na agenda.
        </p>
        <FormHorarios dias={horarios} profissionalId={id} />
      </div>
    </div>
  );
}
