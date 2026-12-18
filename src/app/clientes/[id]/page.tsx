import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { BotoesBaixar } from "@/components/botoes-baixar";
import { Cabecalho } from "@/components/cabecalho";
import { Mensagem } from "@/components/ui";
import { buscarCliente, buscarConfiguracao, podeEditarClientes, podeVerClientes, podeVerTelefone } from "@/lib/clientes";
import { exigirSalao } from "@/lib/sessao";
import { formatarTelefone, hojeEmBrasilia, linkWhatsApp } from "@/lib/telefone-data";
import { alternarCliente, registrarAceiteWhatsapp } from "../acoes";
import { dataHoraBrasil } from "@/lib/salao";
import FormCliente from "../form-cliente";
import { formatarReais } from "@/lib/dinheiro";
import { Abas, Anotacoes, CreditoDebito, Lembretes, type Anotacao, type Lembrete, type LinhaSaldo, type RecebimentoDivida } from "./ficha";
import type { FormaPagamento } from "@/lib/comandas";
import { RemoverDadosCliente } from "../remover-dados";

export const metadata: Metadata = { title: "Cliente | KBLO360" };

export default function PaginaCliente({ params, searchParams }: PageProps<"/clientes/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Ficha params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const cartao = "rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200";

async function Ficha({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, salao, userId } = await exigirSalao();
  if (!podeVerClientes(salao.perfil)) redirect("/painel");
  const veTelefone = podeVerTelefone(salao.perfil);
  const [cliente, config] = await Promise.all([
    buscarCliente(supabase, salao.salaoId, id),
    buscarConfiguracao(supabase, salao.salaoId),
  ]);
  if (!cliente) notFound();
  const removido = Boolean(cliente.removido_em);
  const pode = !removido && podeEditarClientes(salao.perfil, config.profissionaisEditamClientes);
  const whats = linkWhatsApp(cliente.telefone);

  // Aceite de mensagens no WhatsApp: só dono e recepção veem (o banco garante).
  const aceite = veTelefone
    ? (
        await supabase
          .from("consentimentos_whatsapp")
          .select("aceitou, registrado_em")
          .eq("cliente_id", cliente.id)
          .order("registrado_em", { ascending: false })
          .limit(1)
          .maybeSingle()
      ).data
    : null;

  // Ficha (pedido da dona, 08/12/2026): anotações (dono e profissionais), crédito/débito e histórico.
  const veAnotacoes = salao.perfil === "dono" || salao.perfil === "profissional";
  const lancaSaldo = salao.perfil === "dono" || salao.perfil === "recepcao";
  const [notasR, saldoR, abertasR, histR, equipeR, lembR, dividasR, recebR] = await Promise.all([
    veAnotacoes
      ? supabase
          .from("clientes_anotacoes")
          .select("id, texto, autor_id, autor_profissional_id, criado_em, editado_em")
          .eq("cliente_id", cliente.id)
          .order("criado_em", { ascending: false })
      : Promise.resolve({ data: [] }),
    supabase
      .from("clientes_saldo")
      .select("id, tipo, valor_centavos, descricao, data, removido_em, motivo_remocao, pagamento_id")
      .eq("cliente_id", cliente.id)
      .order("data", { ascending: false })
      .order("criado_em", { ascending: false }),
    supabase.rpc("comandas_em_aberto_cliente", { p_cliente_id: cliente.id }),
    supabase.rpc("historico_cliente", { p_cliente_id: cliente.id, p_limite: 200 }),
    supabase.from("profissionais").select("id, nome").eq("salao_id", salao.salaoId),
    // Lembretes de retorno: a RLS mostra ao profissional só os que ele criou.
    supabase
      .from("clientes_lembretes")
      .select("id, data, nota, autor_id, autor_profissional_id, avisado_em")
      .eq("cliente_id", cliente.id)
      .order("data", { ascending: true })
      .limit(100),
    // Dívidas deixadas no pagamento da comanda (decisão da dona, 08/12/2026) e o que já foi pago delas.
    supabase.rpc("dividas_cliente", { p_cliente_id: cliente.id }),
    supabase
      .from("pagamentos")
      .select("id, forma, parcelas, valor_centavos, data_lancamento, removido_em, motivo_remocao, comandas!inner(cliente_id)")
      .eq("comandas.cliente_id", cliente.id)
      .not("quita_divida_de", "is", null)
      .order("criado_em", { ascending: false })
      .limit(100),
  ]);
  const nomeProf = new Map(((equipeR.data ?? []) as { id: string; nome: string }[]).map((x) => [x.id, x.nome]));
  const dataBR = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
  const anotacoes: Anotacao[] = (
    (notasR.data ?? []) as { id: string; texto: string; autor_id: string | null; autor_profissional_id: string | null; criado_em: string; editado_em: string | null }[]
  ).map((n) => ({
    id: n.id,
    texto: n.texto,
    autor: (n.autor_profissional_id && nomeProf.get(n.autor_profissional_id)) || (n.autor_id ? "Gestor" : "Do cadastro"),
    quando: dataHoraBrasil(n.criado_em),
    editada: Boolean(n.editado_em),
    podeMexer: salao.perfil === "dono" || n.autor_id === userId,
  }));
  const hoje = hojeEmBrasilia();
  const lembretes: Lembrete[] = (
    (lembR.data ?? []) as { id: string; data: string; nota: string | null; autor_id: string | null; autor_profissional_id: string | null; avisado_em: string | null }[]
  ).map((l) => ({
    id: l.id,
    data: l.data,
    nota: l.nota,
    autor: l.autor_id === userId ? "você" : (l.autor_profissional_id && nomeProf.get(l.autor_profissional_id)) || "Gestor ou recepção",
    avisado: l.avisado_em ? dataHoraBrasil(l.avisado_em) : null,
    podeMarcar: true,
    podeApagar: salao.perfil === "dono" || l.autor_id === userId,
  }));
  const lembretesDoDia = lembretes.filter((l) => !l.avisado && l.data <= hoje).length;
  const linhasSaldo: LinhaSaldo[] = [
    ...((dividasR.data ?? []) as { pagamento_id: string; comanda_id: string; data: string; valor_centavos: number; pago_centavos: number; falta_centavos: number }[])
      .filter((d) => Number(d.falta_centavos) > 0)
      .map((d) => ({
        id: d.pagamento_id,
        origem: "divida" as const,
        tipo: "debito" as const,
        valor: Number(d.falta_centavos),
        descricao:
          Number(d.pago_centavos) > 0
            ? `Dívida da comanda de ${dataBR(d.data)} (era ${formatarReais(Number(d.valor_centavos))}, já pagou ${formatarReais(Number(d.pago_centavos))})`
            : `Dívida da comanda de ${dataBR(d.data)}`,
        data: dataBR(d.data),
        href: `/comandas/${d.comanda_id}`,
      })),
    ...((abertasR.data ?? []) as { comanda_id: string; aberta_em: string; falta_centavos: number }[]).map((c) => ({
      id: c.comanda_id,
      origem: "comanda" as const,
      tipo: "debito" as const,
      valor: Number(c.falta_centavos),
      descricao: `Comanda de ${dataHoraBrasil(c.aberta_em).slice(0, 10)} ainda aberta`,
      data: dataHoraBrasil(c.aberta_em).slice(0, 10),
      href: `/comandas/${c.comanda_id}`,
    })),
    ...(
      (saldoR.data ?? []) as {
        id: string;
        tipo: "credito" | "debito";
        valor_centavos: number;
        descricao: string;
        data: string;
        removido_em: string | null;
        motivo_remocao: string | null;
        pagamento_id: string | null;
      }[]
    ).map((l) => ({
      id: l.id,
      origem: "lancamento" as const,
      tipo: l.tipo,
      valor: Number(l.valor_centavos),
      descricao: l.descricao,
      data: dataBR(l.data),
      removido: l.removido_em ? (l.motivo_remocao ?? "sem motivo") : null,
      automatico: Boolean(l.pagamento_id), // veio de um pagamento na comanda (17/12/2026)
    })),
  ];
  const recebimentos: RecebimentoDivida[] = (
    (recebR.data ?? []) as { id: string; forma: FormaPagamento; parcelas: number; valor_centavos: number; data_lancamento: string; removido_em: string | null; motivo_remocao: string | null }[]
  ).map((r) => ({
    id: r.id,
    data: dataBR(r.data_lancamento),
    forma: r.forma,
    parcelas: r.parcelas,
    valor: Number(r.valor_centavos),
    removido: r.removido_em ? (r.motivo_remocao ?? "sem motivo") : null,
  }));
  // Histórico do sistema anterior (importado por planilha, 11/12/2026): só consulta. A RLS decide quem vê.
  const { data: antigoR } = await supabase
    .from("historico_antigo")
    .select("data, servico, profissional, valor_centavos")
    .eq("cliente_id", cliente.id)
    .order("data", { ascending: false })
    .limit(500);
  const antigo = new Map<string, { servico: string; profissional: string | null; valor: number | null }[]>();
  for (const h of (antigoR ?? []) as { data: string; servico: string; profissional: string | null; valor_centavos: number | null }[]) {
    const lista = antigo.get(h.data) ?? [];
    lista.push({ servico: h.servico, profissional: h.profissional, valor: h.valor_centavos === null ? null : Number(h.valor_centavos) });
    antigo.set(h.data, lista);
  }

  type LinhaHist = { comanda_id: string; data: string; situacao: string; item: string; profissional: string | null; quantidade: number; valor_centavos: number };
  const historico = new Map<string, { data: string; situacao: string; itens: LinhaHist[] }>();
  for (const h of (histR.data ?? []) as LinhaHist[]) {
    const g = historico.get(h.comanda_id) ?? { data: h.data, situacao: h.situacao, itens: [] };
    g.itens.push(h);
    historico.set(h.comanda_id, g);
  }

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/clientes" />

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-6">
        <Link href="/clientes" className="text-sm font-medium text-slate-600 hover:underline">
          ‹ Voltar para clientes
        </Link>

        <section className={cartao}>
          <div className="flex items-start justify-between gap-3">
            <h1 className={`text-xl font-semibold ${cliente.ativo ? "text-slate-900" : "text-slate-400 line-through"}`}>
              {cliente.nome}
            </h1>
            {whats && (
              <a
                href={whats}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50"
              >
                WhatsApp
              </a>
            )}
          </div>
          {!cliente.ativo && !removido && <p className="mt-1 text-sm text-slate-500">Cliente desativada.</p>}
          {sp.salvo === "1" && (
            <div className="mt-3">
              <Mensagem tipo="aviso">Alterações salvas.</Mensagem>
            </div>
          )}

          {removido ? (
            <p className="mt-3 text-sm text-slate-700">
              Os dados pessoais foram apagados em {dataHoraBrasil(cliente.removido_em!)}, a pedido do cliente (LGPD). Os atendimentos e valores
              continuam no sistema, sem nome. Esta ficha não pode mais ser alterada.
            </p>
          ) : pode ? (
            <div className="mt-5">
              <FormCliente cliente={cliente} hoje={hojeEmBrasilia()} veTelefone={veTelefone} />
            </div>
          ) : (
            <dl className="mt-4 space-y-3 text-sm">
              {veTelefone && (
                <div>
                  <dt className="text-slate-500">Telefone</dt>
                  <dd className="text-slate-900">{formatarTelefone(cliente.telefone) || "—"}</dd>
                </div>
              )}
              <div>
                <dt className="text-slate-500">Nascimento</dt>
                <dd className="text-slate-900">
                  {cliente.nascimento ? cliente.nascimento.split("-").reverse().join("/") : "—"}
                </dd>
              </div>
            </dl>
          )}
        </section>

        <Abas
          abas={[
            ...(veAnotacoes ? [{ id: "anotacoes", titulo: "Anotações", conteudo: <Anotacoes clienteId={cliente.id} anotacoes={anotacoes} podeEscrever={!removido} /> }] : []),
            {
              id: "lembretes",
              titulo: "Lembretes",
              aviso: lembretesDoDia,
              conteudo: <Lembretes clienteId={cliente.id} hoje={hoje} lembretes={lembretes} podeCriar={!removido} />,
            },
            { id: "saldo", titulo: "Crédito / débito", conteudo: <CreditoDebito clienteId={cliente.id} linhas={linhasSaldo} podeLancar={lancaSaldo && !removido} recebimentos={recebimentos} /> },
            {
              id: "historico",
              titulo: "Histórico",
              conteudo: (
                <div className="space-y-6">
                <section className={cartao}>
                  <h2 className="font-semibold text-slate-900">Histórico de atendimentos</h2>
                  {historico.size === 0 ? (
                    <p className="mt-2 text-sm text-slate-500">Nenhum atendimento ainda.</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {[...historico.entries()].map(([comandaId, g]) => (
                        <li key={comandaId} className="rounded-xl ring-1 ring-slate-200">
                          <a href={`/comandas/${comandaId}`} className="flex items-baseline justify-between gap-3 rounded-t-xl bg-slate-50 px-3 py-2 text-sm hover:bg-slate-100">
                            <span className="font-medium text-slate-900">{dataHoraBrasil(g.data).slice(0, 10)}</span>
                            <span className="text-xs text-slate-500">
                              {g.situacao === "fechada" ? "Comanda fechada" : "Comanda aberta"} · {formatarReais(g.itens.reduce((t, i) => t + Number(i.valor_centavos), 0))}
                            </span>
                          </a>
                          <ul className="divide-y divide-slate-100 px-3">
                            {g.itens.map((i, k) => (
                              <li key={k} className="flex justify-between gap-3 py-1.5 text-sm">
                                <span className="text-slate-800">
                                  {i.quantidade > 1 ? `${i.quantidade}x ` : ""}
                                  {i.item}
                                  {i.profissional && <span className="text-slate-500"> · {i.profissional}</span>}
                                </span>
                                <span className="shrink-0 text-slate-700">{formatarReais(Number(i.valor_centavos))}</span>
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                {antigo.size > 0 && (
                  <section className={cartao}>
                    <h2 className="font-semibold text-slate-900">Histórico do sistema anterior</h2>
                    <p className="mt-1 text-xs text-slate-500">Importado de planilha, só para consulta. Não entra no caixa, nas comissões nem nos relatórios.</p>
                    <ul className="mt-3 space-y-3">
                      {[...antigo.entries()].map(([dia, itens]) => (
                        <li key={dia} className="rounded-xl ring-1 ring-slate-200">
                          <div className="flex items-baseline justify-between gap-3 rounded-t-xl bg-slate-50 px-3 py-2 text-sm">
                            <span className="font-medium text-slate-900">{dia.split("-").reverse().join("/")}</span>
                            {itens.some((i) => i.valor !== null) && (
                              <span className="text-xs text-slate-500">{formatarReais(itens.reduce((t, i) => t + (i.valor ?? 0), 0))}</span>
                            )}
                          </div>
                          <ul className="divide-y divide-slate-100 px-3">
                            {itens.map((i, k) => (
                              <li key={k} className="flex justify-between gap-3 py-1.5 text-sm">
                                <span className="text-slate-800">
                                  {i.servico}
                                  {i.profissional && <span className="text-slate-500"> · {i.profissional}</span>}
                                </span>
                                {i.valor !== null && <span className="shrink-0 text-slate-700">{formatarReais(i.valor)}</span>}
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                    {(antigoR ?? []).length >= 500 && <p className="mt-2 text-xs text-slate-500">Mostrando os 500 atendimentos mais recentes.</p>}
                  </section>
                )}
                </div>
              ),
            },
          ]}
        />

        {veTelefone && !removido && (
          <section className={cartao}>
            <h2 className="font-semibold text-slate-900">Mensagens no WhatsApp</h2>
            <p className="mt-1 text-sm text-slate-700">
              {aceite === null
                ? "Ainda não perguntado."
                : aceite.aceitou
                  ? `Aceitou em ${dataHoraBrasil(aceite.registrado_em)}.`
                  : `Não aceitou (registrado em ${dataHoraBrasil(aceite.registrado_em)}).`}
            </p>
            <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm italic text-slate-600">
              &ldquo;Você aceita receber mensagens do {salao.nome} pelo WhatsApp, como lembrete do seu horário, aviso de
              quando for hora de voltar e parabéns no seu aniversário? Você pode pedir para parar quando quiser, é só
              responder SAIR.&rdquo;
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {[
                { valor: "true", rotulo: "Aceitou" },
                { valor: "false", rotulo: "Não aceitou" },
              ].map((b) => (
                <form key={b.valor} action={registrarAceiteWhatsapp}>
                  <input type="hidden" name="cliente_id" value={cliente.id} />
                  <input type="hidden" name="aceitou" value={b.valor} />
                  <button className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
                    {b.rotulo}
                  </button>
                </form>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">Cada resposta fica guardada com data, para a cliente e para a LGPD. Os envios de mensagem chegam depois do lançamento.</p>
          </section>
        )}

        {pode && (
          <form action={alternarCliente} className="text-center">
            <input type="hidden" name="id" value={cliente.id} />
            <input type="hidden" name="ativo" value={cliente.ativo ? "false" : "true"} />
            <button className="rounded-lg px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-white">
              {cliente.ativo ? "Desativar cliente" : "Reativar cliente"}
            </button>
            <p className="mt-2 text-xs text-slate-500">
              Desativar esconde a cliente da lista, sem apagar o histórico.
            </p>
          </form>
        )}

        {salao.perfil === "dono" && !removido && (
          <section className={cartao}>
            <h2 className="font-semibold text-slate-900">O cliente pediu os dados dele?</h2>
            <p className="mt-1 text-sm text-slate-700">
              Pela LGPD, o cliente pode pedir tudo o que o salão guarda sobre ele. Baixe o arquivo e entregue a ele: ficha,
              respostas sobre WhatsApp, horários marcados, serviços, produtos e pagamentos. Comissões e taxas não entram.
            </p>
            <div className="mt-4">
              <BotoesBaixar href={`/clientes/${cliente.id}/baixar`} />
            </div>
            <p className="mt-2 text-xs text-slate-500">Cada vez que o arquivo é baixado, fica anotado no histórico.</p>
          </section>
        )}

        {salao.perfil === "dono" && !removido && <RemoverDadosCliente clienteId={cliente.id} nome={cliente.nome} />}
      </main>
    </div>
  );
}
