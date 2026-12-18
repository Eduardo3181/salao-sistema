import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { hojeBrasilia, somarDias } from "@/lib/agenda";
import { podeVerClientes } from "@/lib/clientes";
import { buscarItensComanda, NOME_FORMA, NOME_SITUACAO_COMANDA, quandoBrasilia, type FormaPagamento, type ResumoComanda, type SituacaoComanda } from "@/lib/comandas";
import { formatarReais } from "@/lib/dinheiro";
import { buscarProdutos } from "@/lib/produtos";
import { buscarProfissionais } from "@/lib/profissionais";
import { buscarCatalogo, buscarPrecosProprios } from "@/lib/servicos";
import { exigirSalao } from "@/lib/sessao";
import { AcoesItem, CancelarComanda, DescontoGeral, JuntarComanda, Lancar } from "./editor";
import { CalcularComissao, Caixinha, FecharSemValor, ReabrirComanda, Receber, RemoverPagamento, type CaixinhaLancada, type Lancamento, type PessoaCaixinha } from "./pagamento";
import { linkWhatsApp } from "@/lib/telefone-data";
import { CheckCircle2, MessageCircle } from "lucide-react";

export const metadata: Metadata = { title: "Comanda | KBLO360" };

export default function PaginaComanda({ params }: PageProps<"/comandas/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Comanda params={params} />
    </Suspense>
  );
}

// Pedido da dona (04/12/2026): a comanda fechada tem que ser bem diferente das abertas.
const ESTILO_CABECALHO: Record<SituacaoComanda, { caixa: string; selo: string; texto: string; whatsapp: string }> = {
  aberta: {
    caixa: "border-l-8 border-blue-600 bg-white text-slate-900 ring-1 ring-slate-200",
    selo: "bg-blue-100 text-blue-800",
    texto: "text-slate-500",
    whatsapp: "text-emerald-800 ring-emerald-300 hover:bg-emerald-50",
  },
  fechada: {
    caixa: "bg-emerald-600 text-white",
    selo: "bg-white text-emerald-700",
    texto: "text-emerald-50",
    whatsapp: "bg-white text-emerald-800 ring-white hover:bg-emerald-50",
  },
  cancelada: {
    caixa: "bg-slate-300 text-slate-800",
    selo: "bg-slate-600 text-white",
    texto: "text-slate-700",
    whatsapp: "bg-white text-emerald-800 ring-white hover:bg-emerald-50",
  },
};

type Pagamento = {
  id: string;
  forma: FormaPagamento;
  valor_centavos: number;
  parcelas: number;
  troco_centavos: number;
  removido_em: string | null;
  motivo_remocao: string | null;
  criado_em: string;
  data_lancamento: string;
  quita_divida_de: string | null;
  vira_credito: boolean;
};

/** "2026-12-03T22:10:00Z" -> "2026-12-03" no horário de Brasília. */
const diaEmBrasilia = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

async function Comanda({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, salao } = await exigirSalao();
  if (salao.perfil === "assistente") redirect("/painel");

  const [{ data: c }, itens, { data: resumoR }, { data: pagR }, catalogo, produtosR, equipe, { data: minhas }, { data: telefone }, { data: comR }] = await Promise.all([
    supabase
      .from("comandas")
      .select("id, situacao, cliente_id, agendamento_id, aberta_em, fechada_em, cancelada_em, motivo_cancelamento, reaberta_em, motivo_reabertura, desconto_centavos, comissao_calculada_em, clientes(nome)")
      .eq("id", id)
      .maybeSingle(),
    buscarItensComanda(supabase, id),
    supabase.rpc("resumo_comanda", { p_comanda_id: id }),
    supabase
      .from("pagamentos")
      .select("id, forma, valor_centavos, parcelas, troco_centavos, removido_em, motivo_remocao, criado_em, data_lancamento, quita_divida_de, vira_credito")
      .eq("comanda_id", id)
      .order("criado_em"),
    buscarCatalogo(supabase, salao.salaoId),
    buscarProdutos(supabase, salao.salaoId, false),
    buscarProfissionais(supabase, salao.salaoId),
    supabase.rpc("minhas_agendas", { p_salao_id: salao.salaoId }),
    // Telefone: dono/recepção sempre; profissional só com a comanda aberta e item dela (regra no banco).
    supabase.rpc("telefone_da_comanda", { p_comanda_id: id }),
    // Comissões: o gestor vê todas; cada profissional só as suas; a recepção nenhuma (regra no banco).
    supabase.from("comissoes").select("id, item_id, profissional_id, papel, valor_centavos, estorno_de").eq("comanda_id", id),
  ]);
  if (!c || !resumoR) notFound();
  const whatsapp = linkWhatsApp((telefone as string | null) ?? null);
  const resumo = resumoR as ResumoComanda;
  const situacao = c.situacao as SituacaoComanda;
  const cliente = (c as unknown as { clientes: { nome: string } | null }).clientes?.nome ?? "Cliente";
  const pagamentos = (pagR ?? []) as Pagamento[];
  const ativos = itens.filter((i) => !i.removido);
  const removidos = itens.filter((i) => i.removido);
  const subtotal = ativos.reduce((s, i) => s + i.total, 0);
  const verTudo = resumo.pode_mexer;

  // Crédito que a cliente deixou no salão (pedido da dona, 17/12/2026): o banco só responde a quem pode receber.
  const { data: creditoR } = await supabase.rpc("credito_cliente_comanda", { p_comanda_id: id });
  const creditoCliente = Number(creditoR ?? 0);

  // "Lançar no dia": sugere o dia do atendimento, dentro do limite de 31 dias.
  // Correção (pedido da dona, 17/12/2026): comanda da agenda usa o dia do HORÁRIO marcado, não o dia em que
  // a comanda foi aberta (quem lança atendimentos de dias anteriores abre a comanda hoje). Comanda avulsa: dia em que abriu.
  const hoje = hojeBrasilia();
  const minimo = somarDias(hoje, -31);
  const { data: horarioR } = c.agendamento_id
    ? await supabase.from("agendamento_itens").select("inicio").eq("agendamento_id", c.agendamento_id).order("inicio").limit(1).maybeSingle()
    : { data: null };
  const diaAtendimento = diaEmBrasilia((horarioR?.inicio as string | undefined) ?? c.aberta_em);
  const sugerido = diaAtendimento < minimo ? minimo : diaAtendimento > hoje ? hoje : diaAtendimento;
  const { data: fechados } = await supabase
    .from("caixas")
    .select("data")
    .eq("salao_id", salao.salaoId)
    .eq("situacao", "fechado")
    .gte("data", minimo);
  const lancamento: Lancamento = {
    sugerido,
    minimo,
    hoje,
    caixasFechados: ((fechados ?? []) as { data: string }[]).map((x) => x.data),
  };

  // O que cada perfil pode fazer na tela (o banco confere tudo de novo).
  const aberta = situacao === "aberta";
  const recepcaoOuDono = salao.perfil === "dono" || salao.perfil === "recepcao";
  const minhaId = salao.perfil === "profissional" ? (((minhas ?? []) as { id: string }[])[0]?.id ?? null) : null;
  const servicos = catalogo.servicos.filter((s) => s.ativo).map((s) => ({ id: s.id, nome: s.nome, preco: Number(s.preco_centavos) }));
  // Preço próprio de cada profissional (decisão da dona, 12/12/2026): a tela mostra o preço certo ao escolher.
  const proprios = await buscarPrecosProprios(supabase, salao.salaoId);
  const produtos = produtosR.filter((p) => p.ativo).map((p) => ({ id: p.id, nome: p.nome, preco: p.preco_centavos }));
  const profissionais = equipe.filter((p) => p.ativo && p.tipo === "profissional").map((p) => ({ id: p.id, nome: p.nome }));
  const assistentes = equipe.filter((p) => p.ativo && p.tipo === "assistente").map((p) => ({ id: p.id, nome: p.nome }));
  const podeLancar = aberta && (recepcaoOuDono || minhaId !== null);

  // Caixinhas desta comanda (a RLS mostra ao profissional só as dele) e a regra do salão (só o gestor lê).
  const [{ data: cxR }, { data: regraR }] = await Promise.all([
    supabase
      .from("caixinhas")
      .select("id, profissional_id, valor_centavos, repasse_centavos, removido_em, motivo_remocao")
      .eq("comanda_id", id)
      .order("criado_em"),
    salao.perfil === "dono"
      ? supabase.from("configuracao_comissao").select("caixinha_taxa, caixinha_repasse").eq("salao_id", salao.salaoId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const caixinhas: CaixinhaLancada[] = ((cxR ?? []) as {
    id: string; profissional_id: string; valor_centavos: number; repasse_centavos: number | null; removido_em: string | null; motivo_remocao: string | null;
  }[]).map((x) => ({
    id: x.id,
    nome: equipe.find((p) => p.id === x.profissional_id)?.nome ?? "Profissional",
    valor: Number(x.valor_centavos),
    repasse: x.repasse_centavos === null ? null : Number(x.repasse_centavos),
    removida: x.removido_em ? (x.motivo_remocao ?? "sem motivo") : null,
  }));
  const totalCaixinhas = caixinhas.filter((x) => !x.removida).reduce((s, x) => s + x.valor, 0);
  const regra = regraR as { caixinha_taxa: "salao" | "profissional"; caixinha_repasse: "comissao" | "caixa" } | null;
  const textoRegra =
    salao.perfil === "dono"
      ? `Regra do salão: ${(regra?.caixinha_taxa ?? "salao") === "salao" ? "a taxa do cartão fica com o salão" : "a parte da taxa do cartão sai da caixinha"}; ${
          (regra?.caixinha_repasse ?? "comissao") === "comissao" ? "a caixinha é paga junto com a comissão" : "a caixinha sai do caixa em dinheiro no mesmo dia"
        }. Para mudar: Configurações > Comissões.`
      : "A taxa do cartão e a forma de repasse seguem a regra que o gestor escolheu nas Configurações.";
  const naComanda = new Set(ativos.flatMap((i) => [i.profissionalId, ...i.assistenteIds]).filter(Boolean) as string[]);
  const pessoasCaixinha: PessoaCaixinha[] = equipe
    .filter((p) => p.ativo)
    .map((p) => ({ id: p.id, nome: p.nome, assistente: p.tipo === "assistente", daComanda: naComanda.has(p.id) }));

  // Outras comandas abertas da mesma cliente: dá para juntar nesta (dono e recepção).
  type Outra = { id: string; aberta_em: string; comanda_itens: { total_centavos: number; removido_em: string | null }[] };
  let outras: Outra[] = [];
  if (aberta && recepcaoOuDono) {
    const { data: o } = await supabase
      .from("comandas")
      .select("id, aberta_em, comanda_itens(total_centavos, removido_em)")
      .eq("salao_id", salao.salaoId)
      .eq("cliente_id", c.cliente_id)
      .eq("situacao", "aberta")
      .neq("id", id)
      .order("aberta_em");
    outras = (o ?? []) as unknown as Outra[];
  }

  // Comissões ativas desta comanda (as estornadas na reabertura não contam).
  type LinhaComissao = { id: string; item_id: string | null; profissional_id: string; papel: "profissional" | "assistente"; valor_centavos: number; estorno_de: string | null };
  const linhasCom = (comR ?? []) as LinhaComissao[];
  const estornadas = new Set(linhasCom.map((l) => l.estorno_de).filter(Boolean));
  const comissoes = linhasCom.filter((l) => !l.estorno_de && !estornadas.has(l.id));
  const nomeDe = new Map(equipe.map((p) => [p.id, p.nome]));
  const nomeItem = new Map(itens.map((i) => [i.id, i.nome]));
  const comissaoPendente = situacao === "fechada" && !c.comissao_calculada_em;

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/comandas" />
      <main className="mx-auto w-full max-w-6xl flex-1 space-y-3 px-4 py-4">
        <Link href="/comandas" className="text-sm font-medium text-slate-600 hover:underline">
          ‹ Voltar para as comandas
        </Link>

        {/* Cabeçalho com a cor da situação: aberta = branca com faixa azul; fechada = verde forte; cancelada = cinza. */}
        <section className={`rounded-2xl px-5 py-3 shadow-sm ${ESTILO_CABECALHO[situacao].caixa}`}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h1 className="text-xl font-semibold">
              {podeVerClientes(salao.perfil) ? (
                <Link href={`/clientes/${c.cliente_id}`} className="hover:underline">{cliente}</Link>
              ) : (
                cliente
              )}
            </h1>
            <span className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold uppercase tracking-wide ${ESTILO_CABECALHO[situacao].selo}`}>
              {situacao === "fechada" && <CheckCircle2 aria-hidden className="h-4 w-4" />}
              {situacao === "fechada" ? "Comanda fechada" : NOME_SITUACAO_COMANDA[situacao]}
            </span>
            {situacao === "fechada" && verTudo && (
              <span className="text-lg font-semibold">{formatarReais(resumo.total_centavos)} pago</span>
            )}
            {whatsapp && (
              <a
                href={whatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className={`ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ring-1 ${ESTILO_CABECALHO[situacao].whatsapp}`}
              >
                <MessageCircle aria-hidden className="h-4 w-4" /> WhatsApp
              </a>
            )}
          </div>
          <p className={`mt-0.5 text-sm ${ESTILO_CABECALHO[situacao].texto}`}>
            Aberta {quandoBrasilia(c.aberta_em)}
            {c.fechada_em && ` · fechada ${quandoBrasilia(c.fechada_em)}`}
            {c.cancelada_em && ` · cancelada ${quandoBrasilia(c.cancelada_em)}`}
            {c.agendamento_id && " · veio da agenda"}
          </p>
          {c.motivo_cancelamento && <p className={`text-sm ${ESTILO_CABECALHO[situacao].texto}`}>Motivo do cancelamento: {c.motivo_cancelamento}</p>}
          {c.reaberta_em && (
            <p className={`text-sm ${situacao === "fechada" ? "text-emerald-50" : "text-amber-800"}`}>
              Reaberta {quandoBrasilia(c.reaberta_em)}: {c.motivo_reabertura}
            </p>
          )}
        </section>

        {outras.map((o) => {
          const itensOutra = o.comanda_itens.filter((i) => !i.removido_em);
          const soma = itensOutra.reduce((s, i) => s + Number(i.total_centavos), 0);
          return (
            <JuntarComanda
              key={o.id}
              comandaId={id}
              outraId={o.id}
              descricao={`${cliente} tem outra comanda aberta (aberta ${quandoBrasilia(o.aberta_em)}, ${itensOutra.length} ${itensOutra.length === 1 ? "item" : "itens"}, ${formatarReais(soma)}). Junte as duas para receber tudo de uma vez.`}
            />
          );
        })}

        {/* Duas colunas no computador (pedidos da dona, 04/12 e 07/12/2026): itens largos à esquerda; à direita o pagamento, que abre num botão só. */}
        <div className="grid gap-3 md:grid-cols-3 md:items-start">
        <div className="space-y-3 md:col-span-2">
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="font-semibold text-slate-900">{verTudo ? "Itens" : "Seus itens"}</h2>
          {ativos.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum item lançado ainda.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
              {ativos.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-900">
                      {i.quantidade > 1 ? `${i.quantidade}× ` : ""}
                      {i.nome}
                    </span>
                    <span className="block text-slate-500">
                      {i.tipo === "servico" ? "Serviço" : "Produto"}
                      {i.profissional ? ` · ${i.profissional}` : ""}
                      {i.assistentes.length ? ` · assistente: ${i.assistentes.join(", ")}` : ""}
                    </span>
                    {(i.precoUnitario !== i.precoTabela || i.desconto > 0) && (
                      <span className="block text-xs text-slate-500">
                        Tabela {formatarReais(i.precoTabela)}
                        {i.precoUnitario !== i.precoTabela && ` · cobrado ${formatarReais(i.precoUnitario)}`}
                        {i.desconto > 0 && ` · desconto ${formatarReais(i.desconto)}`}
                      </span>
                    )}
                    {aberta && (
                      <AcoesItem
                        comandaId={id}
                        item={i}
                        podeEditar={recepcaoOuDono || (minhaId !== null && i.profissionalId === minhaId)}
                        podeAlterarPreco={resumo.pode_alterar_preco}
                        podeExcluir={recepcaoOuDono}
                        assistentes={assistentes}
                        servicos={servicos}
                        proprios={proprios}
                      />
                    )}
                  </span>
                  <span className="shrink-0 font-medium text-slate-900">{formatarReais(i.total)}</span>
                </li>
              ))}
            </ul>
          )}

          <dl className="space-y-1 border-t border-slate-100 pt-3 text-sm">
            {verTudo && (Number(c.desconto_centavos) > 0 || totalCaixinhas > 0) && (
              <div className="flex justify-between text-slate-600"><dt>Soma dos itens</dt><dd>{formatarReais(subtotal)}</dd></div>
            )}
            {verTudo && Number(c.desconto_centavos) > 0 && (
              <div className="flex justify-between text-slate-600"><dt>Desconto na comanda</dt><dd>− {formatarReais(Number(c.desconto_centavos))}</dd></div>
            )}
            {verTudo && totalCaixinhas > 0 && (
              <div className="flex justify-between text-slate-600"><dt>Caixinha</dt><dd>+ {formatarReais(totalCaixinhas)}</dd></div>
            )}
            <div className="flex justify-between text-base font-semibold text-slate-900">
              <dt>{verTudo ? "Total" : "Total dos seus itens"}</dt>
              <dd>{formatarReais(verTudo ? resumo.total_centavos : subtotal)}</dd>
            </div>
            {verTudo && resumo.pago_centavos !== null && resumo.pago_centavos > 0 && (
              <div className="flex justify-between text-slate-600"><dt>Pago</dt><dd>{formatarReais(resumo.pago_centavos)}</dd></div>
            )}
            {verTudo && situacao === "aberta" && resumo.falta_centavos !== null && (
              <div className="flex justify-between font-semibold text-blue-700"><dt>Falta receber</dt><dd>{formatarReais(resumo.falta_centavos)}</dd></div>
            )}
          </dl>
          {aberta && verTudo && resumo.pode_alterar_preco && ativos.length > 0 && (
            <DescontoGeral comandaId={id} atual={Number(c.desconto_centavos)} />
          )}
          {!verTudo && (
            <p className="text-xs text-slate-500">Esta comanda tem itens de outro profissional. O total e o pagamento ficam com a recepção ou o gestor.</p>
          )}
          {podeLancar && (
            <Lancar
              comandaId={id}
              servicos={servicos}
              proprios={proprios}
              produtos={produtos}
              profissionais={profissionais}
              minhaId={minhaId}
              podeAlterarPreco={resumo.pode_alterar_preco}
            />
          )}
        </section>
        {removidos.length > 0 && (
          <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <h2 className="text-sm font-semibold text-slate-700">Itens excluídos</h2>
            <ul className="space-y-1 text-sm text-slate-500">
              {removidos.map((i) => (
                <li key={i.id}>
                  <span className="line-through">{i.nome} ({formatarReais(i.total)})</span> · {i.removido!.motivo}
                </li>
              ))}
            </ul>
          </section>
        )}
        </div>

        <div className="space-y-3">
        {verTudo && pagamentos.length > 0 && (
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <h2 className="font-semibold text-slate-900">Pagamentos</h2>
            <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
              {pagamentos.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span className={p.removido_em ? "text-slate-400" : "text-slate-800"}>
                    <span className={p.removido_em ? "line-through" : ""}>
                      {p.quita_divida_de ? "Dívida paga depois · " : ""}
                      {p.vira_credito ? "Deixado de crédito · " : ""}
                      {NOME_FORMA[p.forma]}
                      {p.forma === "credito_parcelado" ? ` em ${p.parcelas}x` : ""}
                      {Number(p.troco_centavos) > 0 ? ` · troco ${formatarReais(Number(p.troco_centavos))}` : ""}
                    </span>
                    {(p.vira_credito || p.forma === "credito_cliente") && !p.removido_em && c.cliente_id && (
                      <Link href={`/clientes/${c.cliente_id}`} className="block text-xs text-emerald-700 hover:underline">
                        {p.vira_credito ? "Valor a mais: ficou de crédito na ficha da cliente" : "Pago com o crédito que a cliente tinha"}
                      </Link>
                    )}
                    {p.forma === "divida" && !p.removido_em && c.cliente_id && (
                      <Link href={`/clientes/${c.cliente_id}`} className="block text-xs text-blue-700 hover:underline">
                        Fica na ficha da cliente (Crédito / débito)
                      </Link>
                    )}
                    {p.quita_divida_de && (
                      <span className="block text-xs text-slate-500">Recebido em {p.data_lancamento.split("-").reverse().join("/")} (entrou no caixa desse dia)</span>
                    )}
                    {!p.quita_divida_de && p.data_lancamento !== diaEmBrasilia(p.criado_em) && (
                      <span className="block text-xs text-slate-500">
                        Lançado em {p.data_lancamento.split("-").reverse().join("/")} (registrado {quandoBrasilia(p.criado_em)})
                      </span>
                    )}
                    {p.removido_em && <span className="block text-xs">Removido: {p.motivo_remocao}</span>}
                  </span>
                  <span className={`font-medium ${p.removido_em ? "text-slate-400 line-through" : "text-slate-800"}`}>
                    {formatarReais(Number(p.valor_centavos))}
                  </span>
                  {aberta && recepcaoOuDono && !p.removido_em && <RemoverPagamento comandaId={id} pagamentoId={p.id} />}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Sequência até o fechamento: itens -> caixinha -> receber (pedido da dona, 07/12/2026) */}
        {situacao !== "cancelada" && (caixinhas.length > 0 || (aberta && resumo.pode_receber && ativos.length > 0)) && (
          <Caixinha
            comandaId={id}
            pessoas={pessoasCaixinha}
            caixinhas={caixinhas}
            podeLancar={aberta && resumo.pode_receber && ativos.length > 0}
            podeRemover={aberta && recepcaoOuDono}
            regra={textoRegra}
          />
        )}
        {aberta && resumo.pode_receber && resumo.falta_centavos !== null && ativos.length > 0 &&
          (resumo.falta_centavos > 0 ? (
            <Receber
              key={resumo.falta_centavos}
              comandaId={id}
              falta={resumo.falta_centavos}
              lancamento={lancamento}
              temCliente={Boolean(c.cliente_id)}
              agenda={`/agenda?data=${diaAtendimento}`}
              creditoCliente={creditoCliente}
            />
          ) : (
            <FecharSemValor comandaId={id} lancamento={lancamento} agenda={`/agenda?data=${diaAtendimento}`} />
          ))}
        {aberta && !resumo.pode_receber && verTudo && ativos.length > 0 && (
          <p className="px-1 text-sm text-slate-500">O pagamento é recebido pela recepção ou pelo gestor.</p>
        )}

        {aberta && recepcaoOuDono && (
          <div className="px-1">
            <CancelarComanda comandaId={id} />
          </div>
        )}
        {situacao === "fechada" && (
          <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <h2 className="font-semibold text-slate-900">Comissões</h2>
            {comissaoPendente ? (
              recepcaoOuDono ? (
                <CalcularComissao comandaId={id} />
              ) : (
                <p className="text-sm text-slate-500">A comissão desta comanda ainda não foi calculada.</p>
              )
            ) : comissoes.length > 0 ? (
              <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
                {comissoes.map((l) => (
                  <li key={l.id} className="flex justify-between gap-3 px-3 py-2 text-sm">
                    <span className="text-slate-800">
                      {nomeDe.get(l.profissional_id) ?? "Profissional"}
                      {l.papel === "assistente" ? " (assistente)" : ""}
                      <span className="block text-xs text-slate-500">{l.item_id ? (nomeItem.get(l.item_id) ?? "Item") : "Caixinha"}</span>
                    </span>
                    <span className="font-medium text-slate-800">{formatarReais(Number(l.valor_centavos))}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">
                {salao.perfil === "recepcao" ? "Comissões calculadas. Os valores ficam com o gestor e com cada profissional." : "Nenhuma comissão nesta comanda."}
              </p>
            )}
            {!comissaoPendente && <p className="text-xs text-slate-500">Calculadas com a regra do dia do fechamento. Se a comanda for reaberta, são desfeitas e calculadas de novo ao fechar.</p>}
          </section>
        )}
        {situacao === "fechada" && recepcaoOuDono && (
          <div className="px-1">
            <ReabrirComanda comandaId={id} />
          </div>
        )}

        </div>
        </div>
      </main>
    </div>
  );
}
