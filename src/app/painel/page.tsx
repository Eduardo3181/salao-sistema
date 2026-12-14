import { ShieldCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { hojeBrasilia, inicioDoDia } from "@/lib/agenda";
import {
  buscarMeuSalao,
  dataHoraBrasil,
  atividadeEssencial,
  descreverAuditoria,
  ENTIDADES_ESSENCIAIS,
  NOME_PERFIL,
  type ContextoComandas,
  type MembroEquipe,
  type RegistroAuditoria,
} from "@/lib/salao";
import { aplicativoConfirmado } from "@/lib/dupla";
import { usuarioLogado } from "@/lib/supabase/server";
import { mudarAcesso } from "./acoes-equipe";
import FormEquipe from "./form-equipe";
import { RemoverPessoa } from "./remover-pessoa";
import { LembretesDoDia, type AvisoLembrete } from "./lembretes";
import { AniversariantesDoDia, type AniversarianteDoDia } from "./aniversarios";
import { linkWhatsApp } from "@/lib/telefone-data";
import { LinkAgendamento } from "./link-agendamento";

export const metadata: Metadata = { title: "Painel | KBLO360" };

export default function PaginaPainel() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Painel />
    </Suspense>
  );
}

const cartao = "rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200";

async function Painel() {
  const { supabase, userId } = await usuarioLogado();
  if (!userId) redirect("/auth/sair");

  const salao = await buscarMeuSalao(supabase, userId);
  if (!salao) redirect("/novo-salao");
  if (salao.trocarSenha) redirect("/trocar-senha");

  const ehDono = salao.perfil === "dono";

  // Atalho do link de agendamento online (pedido da dona, 13/12/2026): gestor e recepção.
  const mostraLink = ehDono || salao.perfil === "recepcao";
  let linkAgendar: { url: string | null; ativo: boolean } = { url: null, ativo: false };
  if (mostraLink) {
    const { data: cfg } = await supabase.from("configuracao_online").select("slug, ativo").eq("salao_id", salao.salaoId).maybeSingle();
    if (cfg?.slug) {
      const h = await headers();
      const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
      const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
      linkAgendar = { url: `${protocolo}://${host}/agendar/${cfg.slug}`, ativo: Boolean(cfg.ativo) };
    }
  }

  // Só o gestor enxerga equipe e auditoria (o banco garante isso; aqui só evitamos a consulta).
  const [{ data: auditoria }, { data: equipe }] = ehDono
    ? await Promise.all([
        supabase
          .from("audit_log")
          .select("id, user_id, acao, entidade, entidade_id, antes, depois, em")
          .eq("salao_id", salao.salaoId)
          .in("entidade", [...ENTIDADES_ESSENCIAIS])
          .order("em", { ascending: false })
          .limit(150),
        supabase.rpc("equipe_do_salao", { p_salao_id: salao.salaoId }),
      ])
    : [{ data: null }, { data: null }];

  const membros = (equipe ?? []) as MembroEquipe[];
  // Só correções e ações sensíveis (pedido da dona, 11/12/2026): sem agenda, cadastros nem o dia a dia das comandas.
  const registros = ((auditoria ?? []) as RegistroAuditoria[]).filter(atividadeEssencial).slice(0, 30);
  const unicos = (xs: unknown[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && x.length > 0))];
  const campo = (r: RegistroAuditoria, c: string) => r.depois?.[c] ?? r.antes?.[c];

  // Comandas: a auditoria guarda só ids; busca o serviço/produto e o cliente de cada comanda para a frase.
  const idsItensAssistentes = unicos(registros.filter((r) => r.entidade === "comanda_item_assistentes").map((r) => campo(r, "item_id")));
  const itensAssistentes = idsItensAssistentes.length
    ? (((await supabase.from("comanda_itens").select("id, comanda_id, servico_id, produto_id").in("id", idsItensAssistentes)).data ?? []) as {
        id: string;
        comanda_id: string;
        servico_id: string | null;
        produto_id: string | null;
      }[])
    : [];
  const idsComandas = unicos([
    ...registros.filter((r) => r.entidade === "comandas").map((r) => r.entidade_id),
    ...registros.filter((r) => r.entidade === "comanda_itens" || r.entidade === "pagamentos" || r.entidade === "caixinhas").map((r) => campo(r, "comanda_id")),
    ...itensAssistentes.map((i) => i.comanda_id),
  ]);
  const clientePorComanda = idsComandas.length
    ? (((await supabase.from("comandas").select("id, cliente_id").in("id", idsComandas)).data ?? []) as { id: string; cliente_id: string }[])
    : [];
  const idsServicosProdutos = unicos([
    ...registros.filter((r) => r.entidade === "comanda_itens").flatMap((r) => [campo(r, "servico_id"), campo(r, "produto_id")]),
    ...itensAssistentes.flatMap((i) => [i.servico_id, i.produto_id]),
  ]);
  const nomeServicoProduto = new Map<string, string>(
    idsServicosProdutos.length
      ? (
          await Promise.all([
            supabase.from("servicos").select("id, nome").in("id", idsServicosProdutos),
            supabase.from("produtos").select("id, nome").in("id", idsServicosProdutos),
          ])
        ).flatMap((q) => ((q.data ?? []) as { id: string; nome: string }[]).map((x) => [x.id, x.nome] as [string, string]))
      : [],
  );

  // A auditoria de clientes não guarda o nome (LGPD): busca o nome atual de quem aparece no registro.
  const idsClientes = unicos([
    ...registros.map((r) =>
      r.entidade === "clientes"
        ? r.entidade_id
        : r.entidade === "consentimentos_whatsapp" || r.entidade === "agendamentos" || r.entidade === "clientes_anotacoes" || r.entidade === "clientes_saldo" || r.entidade === "clientes_lembretes"
          ? campo(r, "cliente_id")
          : null,
    ),
    ...clientePorComanda.map((c) => c.cliente_id),
  ]);
  const nomesProfissionais = new Map(
    ehDono
      ? ((await supabase.from("profissionais").select("id, nome").eq("salao_id", salao.salaoId)).data ?? []).map((p) => [
          p.id as string,
          p.nome as string,
        ])
      : [],
  );
  const nomesClientes = new Map(
    idsClientes.length
      ? ((await supabase.from("clientes").select("id, nome").in("id", idsClientes)).data ?? []).map((c) => [c.id as string, c.nome as string])
      : [],
  );
  const contextoComandas: ContextoComandas = {
    clienteDaComanda: new Map(clientePorComanda.map((c) => [c.id, nomesClientes.get(c.cliente_id) ?? "cliente removido"])),
    nomeServicoProduto,
    itens: new Map(
      itensAssistentes.map((i) => [i.id, { nome: nomeServicoProduto.get(i.servico_id ?? i.produto_id ?? "") ?? "um serviço", comandaId: i.comanda_id }]),
    ),
  };
  const temProfissionais = ehDono
    ? ((await supabase.from("profissionais").select("id", { count: "exact", head: true }).eq("salao_id", salao.salaoId))
        .count ?? 0) > 0
    : false;
  const temServicos = ehDono
    ? ((await supabase.from("servicos").select("id", { count: "exact", head: true }).eq("salao_id", salao.salaoId))
        .count ?? 0) > 0
    : false;
  // Aviso: comandas abertas de dias anteriores (a RLS conta só as que a pessoa pode ver).
  const comandasAntigas =
    salao.perfil === "assistente"
      ? 0
      : ((
          await supabase
            .from("comandas")
            .select("id", { count: "exact", head: true })
            .eq("salao_id", salao.salaoId)
            .eq("situacao", "aberta")
            .lt("aberta_em", inicioDoDia(hojeBrasilia()))
        ).count ?? 0);
  // Aviso do caixa (dono e recepção): caixa de hoje não aberto ou caixa de dia anterior esquecido aberto.
  const caixas =
    salao.perfil === "dono" || salao.perfil === "recepcao"
      ? (((
          await supabase
            .from("caixas")
            .select("data, situacao")
            .eq("salao_id", salao.salaoId)
            .or(`data.eq.${hojeBrasilia()},situacao.eq.aberto`)
        ).data ?? []) as { data: string; situacao: string }[])
      : null;
  const caixaHojeAberto = caixas ? caixas.some((c) => c.data === hojeBrasilia()) : true;
  const caixaEsquecido = caixas ? caixas.find((c) => c.data < hojeBrasilia() && c.situacao === "aberto") : undefined;
  // Aviso de contas (só o gestor): vencem hoje ou estão atrasadas.
  const contasPendentes = ehDono
    ? (((
        await supabase
          .from("despesas")
          .select("vencimento")
          .eq("salao_id", salao.salaoId)
          .lte("vencimento", hojeBrasilia())
          .is("pago_em", null)
          .is("cancelado_em", null)
          .limit(500)
      ).data ?? []) as { vencimento: string }[])
    : [];
  const contasAtrasadas = contasPendentes.filter((c) => c.vencimento < hojeBrasilia()).length;
  const contasHoje = contasPendentes.length - contasAtrasadas;
  // Lembretes de retorno do dia (pedido da dona, 08/12/2026): quem criou, o gestor e a recepção.
  const primeiroNome = (n: string) => n.trim().split(/\s+/)[0];
  const lembretes: AvisoLembrete[] =
    salao.perfil === "assistente"
      ? []
      : (
          ((await supabase.rpc("lembretes_para_avisar", { p_salao_id: salao.salaoId })).data ?? []) as {
            id: string;
            cliente_id: string;
            cliente: string;
            telefone: string | null;
            recusou_mensagens: boolean;
            data: string;
            nota: string | null;
            profissional: string | null;
          }[]
        ).map((l) => {
          const base = linkWhatsApp(l.telefone);
          const texto = `Olá, ${primeiroNome(l.cliente)}! Tudo bem? Aqui é do ${salao.nome}. Está chegando a hora do seu retorno. Quer agendar um horário?`;
          return {
            id: l.id,
            clienteId: l.cliente_id,
            cliente: l.cliente,
            whatsapp: base ? `${base}?text=${encodeURIComponent(texto)}` : null,
            semWhatsapp: base ? null : l.telefone ? "O telefone do cadastro não é celular, por isso não há botão do WhatsApp." : "Sem telefone no cadastro, por isso não há botão do WhatsApp.",
            recusouMensagens: l.recusou_mensagens,
            data: l.data,
            nota: l.nota,
            profissional: l.profissional,
          };
        });
  // Aniversariantes de hoje (pedido da dona, 08/12/2026): dono e recepção, que veem o telefone.
  const diaDeHoje = hojeBrasilia();
  const aniversariantes: AniversarianteDoDia[] =
    salao.perfil === "dono" || salao.perfil === "recepcao"
      ? (
          ((await supabase.rpc("aniversariantes_do_mes", { p_salao_id: salao.salaoId, p_mes: Number(diaDeHoje.slice(5, 7)) })).data ?? []) as {
            id: string;
            nome: string;
            dia: number;
            telefone: string | null;
            aceitou_whatsapp: boolean | null;
          }[]
        )
          .filter((p) => p.dia === Number(diaDeHoje.slice(8, 10)))
          .map((p) => {
            const base = linkWhatsApp(p.telefone);
            const texto = `Feliz aniversário, ${primeiroNome(p.nome)}! O ${salao.nome} deseja um dia lindo e um ano cheio de coisas boas para você!`;
            return {
              id: p.id,
              nome: p.nome,
              whatsapp: base ? `${base}?text=${encodeURIComponent(texto)}` : null,
              recusou: p.aceitou_whatsapp === false,
              telefone: Boolean(p.telefone),
            };
          })
      : [];
  // Recomendação (só o gestor): ligar a dupla verificação.
  const semDupla = ehDono && !(await aplicativoConfirmado(supabase));
  const nomePorUsuario = new Map(membros.map((m) => [m.user_id, m.nome ?? m.email]));
  const autor = (id: string | null) =>
    id === userId ? "por você" : id && nomePorUsuario.get(id) ? `por ${nomePorUsuario.get(id)}` : "pelo sistema";

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/painel" />

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-6">
        {mostraLink && <LinkAgendamento url={linkAgendar.url} ativo={linkAgendar.ativo} podeConfigurar={ehDono} />}
        {semDupla && (
          <Link
            href="/dupla-verificacao"
            className="flex items-center gap-3 rounded-2xl bg-white px-5 py-4 text-slate-800 shadow-sm ring-1 ring-blue-200 hover:bg-blue-50"
          >
            <ShieldCheck aria-hidden className="h-5 w-5 shrink-0 text-blue-600" />
            <span className="flex-1 text-sm">
              <strong>Proteja a sua conta com a dupla verificação.</strong> Além da senha, um código do celular. Leva 2 minutos.
            </span>
            <span className="text-sm font-semibold text-blue-600">Ligar</span>
          </Link>
        )}
        {caixaEsquecido && (
          <Link
            href={`/caixa?d=${caixaEsquecido.data}`}
            className="flex items-center gap-3 rounded-2xl bg-amber-50 px-5 py-4 text-amber-900 shadow-sm ring-1 ring-amber-200 hover:bg-amber-100"
          >
            <TriangleAlert aria-hidden className="h-5 w-5 shrink-0" />
            <span className="flex-1 text-sm">
              <strong>O caixa de {caixaEsquecido.data.split("-").reverse().join("/")} ficou aberto.</strong> Feche para conferir o dia.
            </span>
            <span className="text-sm font-semibold">Ver</span>
          </Link>
        )}
        {(contasAtrasadas > 0 || contasHoje > 0) && (
          <Link
            href="/despesas"
            className="flex items-center gap-3 rounded-2xl bg-red-50 px-5 py-4 text-red-900 shadow-sm ring-1 ring-red-200 hover:bg-red-100"
          >
            <TriangleAlert aria-hidden className="h-5 w-5 shrink-0" />
            <span className="flex-1 text-sm">
              <strong>
                {[
                  contasAtrasadas > 0 && (contasAtrasadas === 1 ? "1 conta atrasada" : `${contasAtrasadas} contas atrasadas`),
                  contasHoje > 0 && (contasHoje === 1 ? "1 conta vence hoje" : `${contasHoje} contas vencem hoje`),
                ]
                  .filter(Boolean)
                  .join(" e ")}
                .
              </strong>
            </span>
            <span className="text-sm font-semibold">Ver</span>
          </Link>
        )}
        {!caixaHojeAberto && (
          <Link
            href="/caixa"
            className="flex items-center gap-3 rounded-2xl bg-sky-50 px-5 py-4 text-sky-900 shadow-sm ring-1 ring-sky-200 hover:bg-sky-100"
          >
            <span className="flex-1 text-sm">
              <strong>O caixa de hoje ainda não foi aberto.</strong> Abra com o troco inicial.
            </span>
            <span className="text-sm font-semibold">Abrir</span>
          </Link>
        )}
        <AniversariantesDoDia pessoas={aniversariantes} />
        <LembretesDoDia lembretes={lembretes} hoje={hojeBrasilia()} />
        {comandasAntigas > 0 && (
          <Link
            href="/comandas"
            className="flex items-center gap-3 rounded-2xl bg-amber-50 px-5 py-4 text-amber-900 shadow-sm ring-1 ring-amber-200 hover:bg-amber-100"
          >
            <TriangleAlert aria-hidden className="h-5 w-5 shrink-0" />
            <span className="flex-1 text-sm">
              <strong>
                {comandasAntigas === 1 ? "1 comanda aberta" : `${comandasAntigas} comandas abertas`} de dias anteriores.
              </strong>{" "}
              Confira se falta receber ou fechar.
            </span>
            <span className="text-sm font-semibold">Ver</span>
          </Link>
        )}
        {/* Pedido da dona (13/12/2026): com os 3 primeiros passos feitos, o quadro de boas-vindas some. */}
        {!(ehDono && temServicos && temProfissionais && membros.length > 1) && (
          <section className={cartao}>
          <h1 className="text-xl font-semibold text-slate-900">Bem-vindo(a)!</h1>
          {ehDono ? (
            <>
              <p className="mt-2 text-slate-600">
                Primeiros passos. Nenhum é obrigatório: faça na ordem que quiser e volte quando precisar.
              </p>
              <ol className="mt-4 space-y-2">
                <PassoInicial
                  feito={temServicos}
                  href="/servicos"
                  titulo="Cadastrar os serviços"
                  detalhe="Nome, duração e preço de cada serviço."
                />
                <PassoInicial
                  feito={temProfissionais}
                  href="/profissionais"
                  titulo="Cadastrar quem atende"
                  detalhe="Profissionais e assistentes. Se você atende, cadastre-se também."
                />
                <PassoInicial
                  feito={membros.length > 1}
                  href="#equipe"
                  titulo="Dar acesso à equipe (opcional)"
                  detalhe="Só para quem precisa entrar no sistema, como a recepção."
                />
              </ol>
            </>
          ) : (
            <p className="mt-2 text-slate-600">
              {salao.perfil === "assistente"
                ? "A sua agenda e as suas comissões vão aparecer aqui nas próximas etapas."
                : "Use o menu acima. Agenda, comanda, comissões e caixa vão aparecer aqui nas próximas etapas."}
            </p>
          )}
          </section>
        )}

        {ehDono && (
          <section id="equipe" className={`${cartao} scroll-mt-4`}>
            <h2 className="font-semibold text-slate-900">Equipe com acesso ao sistema</h2>
            <p className="mt-1 text-sm text-slate-500">
              Opcional. Adicione só quem precisa entrar no sistema (ex.: recepcionista). Quem só atende
              não precisa de acesso. Salão com uma pessoa só não precisa adicionar ninguém.
            </p>

            <ul className="mt-4 divide-y divide-slate-100">
              {membros.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className={`truncate text-sm font-medium ${m.ativo ? "text-slate-900" : "text-slate-400 line-through"}`}>
                      {m.nome ?? (m.user_id === userId ? "Você" : m.email)}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {NOME_PERFIL[m.perfil]} · {m.email}
                      {!m.ativo && " · sem acesso"}
                      {m.ativo && m.trocar_senha && " · ainda não entrou"}
                    </p>
                  </div>
                  {m.perfil !== "dono" && (
                    <div className="flex flex-wrap justify-end gap-2">
                      <form action={mudarAcesso}>
                        <input type="hidden" name="membro_id" value={m.id} />
                        <input type="hidden" name="ativo" value={m.ativo ? "false" : "true"} />
                        <button className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
                          {m.ativo ? "Tirar acesso" : "Devolver acesso"}
                        </button>
                      </form>
                      {!m.ativo && <RemoverPessoa membroId={m.id} nome={m.nome ?? m.email} />}
                    </div>
                  )}
                </li>
              ))}
            </ul>

            <div className="mt-4 border-t border-slate-100 pt-4">
              <FormEquipe />
            </div>
          </section>
        )}

        {auditoria && (
          <section className={cartao}>
            <h2 className="font-semibold text-slate-900">Registro de atividades</h2>
            <p className="mt-1 text-sm text-slate-500">
              Correções importantes: reabertura e cancelamento de comanda, desconto, serviço cancelado ou trocado, pagamento excluído, reabertura de caixa e mudanças de comissão, configuração e preço. Só o gestor vê
              esta lista.
            </p>
            <ul className="mt-4 divide-y divide-slate-100">
              {registros.length === 0 && <li className="py-3 text-sm text-slate-500">Nenhuma correção registrada ainda.</li>}
              {registros.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 py-3 sm:flex-row sm:justify-between sm:gap-4">
                  <span className="text-sm text-slate-800">{descreverAuditoria(r, nomesClientes, nomesProfissionais, contextoComandas)}</span>
                  <span className="shrink-0 text-xs text-slate-500">
                    {dataHoraBrasil(r.em)} · {autor(r.user_id)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}

/** Um item da lista de primeiros passos (com link quando já está disponível). */
function PassoInicial({ titulo, detalhe, href, feito }: { titulo: string; detalhe: string; href?: string; feito?: boolean }) {
  const conteudo = (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
          feito ? "bg-emerald-600 text-white" : "ring-1 ring-slate-300 text-transparent"
        }`}
      >
        ✓
      </span>
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${href ? "text-blue-700" : "text-slate-500"}`}>
          {titulo}
          {feito && <span className="sr-only"> (feito)</span>}
        </span>
        <span className="block text-xs text-slate-500">{detalhe}</span>
      </span>
    </div>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className="block rounded-lg p-2 hover:bg-slate-50">
          {conteudo}
        </Link>
      ) : (
        <div className="p-2">{conteudo}</div>
      )}
    </li>
  );
}
