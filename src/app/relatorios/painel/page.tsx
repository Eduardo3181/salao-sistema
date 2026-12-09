import { ArrowDown, ArrowRight, ArrowUp, Lightbulb, ThumbsUp, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { Mensagem } from "@/components/ui";
import { hojeBrasilia } from "@/lib/agenda";
import { FORMAS_SEM_DINHEIRO, NOME_FORMA, type FormaPagamento } from "@/lib/comandas";
import { formatarReais } from "@/lib/dinheiro";
import { analisarNegocio, type DadosPainel } from "@/lib/pontos-negocio";
import { agruparPrevisao, type DiaPrevisao } from "@/lib/previsao";
import { exigirSalao } from "@/lib/sessao";
import { Barras, Colunas } from "./graficos";

export const metadata: Metadata = { title: "Painel do negócio | KBLO360" };

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MES_CURTO = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DIAS_LONGOS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

type Painel = {
  mes: string;
  meses: { mes: string; faturamento: number; atendimentos: number; clientes: number; novas: number }[];
  anterior: { faturamento: number; atendimentos: number; clientes: number };
  dias_semana: { dia: number; faturamento: number; atendimentos: number }[];
  horas: { hora: number; atendimentos: number }[];
  agenda: { marcados: number; faltas: number; cancelados: number };
  profissionais: { nome: string; faturamento: number; atendimentos: number }[];
  servicos: { nome: string; tipo: string; quantidade: number; faturamento: number; faturamento_anterior: number }[];
  formas: { forma: FormaPagamento; total: number }[];
};

export default function PaginaPainel({ searchParams }: PageProps<"/relatorios/painel">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <PainelNegocio searchParams={searchParams} />
    </Suspense>
  );
}

const cartao = "space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200";
const n = (v: unknown) => Number(v ?? 0);
const nomeMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
const curtoMes = (m: string) => `${MES_CURTO[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
function somarMes(m: string, k: number) {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1));
  return d.toISOString().slice(0, 7);
}
const pct = (parte: number, todo: number) => (todo > 0 ? Math.round((parte / todo) * 100) : 0);

/** Variação em relação ao mês anterior, com seta e texto (nunca só cor). */
function Variacao({ atual, anterior, mesAnterior }: { atual: number; anterior: number; mesAnterior: string }) {
  if (anterior <= 0) return <p className="text-xs text-slate-500">{atual > 0 ? `Sem movimento em ${mesAnterior}` : "—"}</p>;
  const v = Math.round(((atual - anterior) / anterior) * 100);
  const Icone = v > 0 ? ArrowUp : v < 0 ? ArrowDown : ArrowRight;
  const cor = v > 0 ? "text-emerald-700" : v < 0 ? "text-red-700" : "text-slate-600";
  return (
    <p className={`flex items-center gap-1 text-xs font-medium ${cor}`}>
      <Icone aria-hidden className="h-3.5 w-3.5" />
      {v > 0 ? `${v}% a mais` : v < 0 ? `${Math.abs(v)}% a menos` : "Igual"} que {mesAnterior}
    </p>
  );
}

function Numero({ rotulo, valor, children }: { rotulo: string; valor: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <p className="text-sm text-slate-500">{rotulo}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{valor}</p>
      <div className="mt-1">{children}</div>
    </div>
  );
}

async function PainelNegocio({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) redirect("/painel");

  const mesHoje = hojeBrasilia().slice(0, 7);
  const pedido = typeof sp.mes === "string" && /^\d{4}-\d{2}$/.test(sp.mes) ? sp.mes : mesHoje;
  const mes = pedido > mesHoje ? mesHoje : pedido;
  const { data, error } = await supabase.rpc("painel_negocio", { p_salao_id: salao.salaoId, p_mes: `${mes}-01` });
  if (error) console.error("painel_negocio falhou:", error.code);
  const p = data as Painel | null;
  // Pontos fortes e de atenção (parte 3): usa os números do painel e quantas clientes sumiram (60 dias).
  // é a situação de hoje: só faz sentido no mês atual e no anterior
  const sumidas = p && mes >= somarMes(mesHoje, -1) ? ((await supabase.rpc("clientes_sumidas", { p_salao_id: salao.salaoId, p_dias: 60 })).data ?? []).length : null;
  const pontos = p ? analisarNegocio(p as unknown as DadosPainel, { mesEmAndamento: mes === mesHoje, sumidas }) : null;

  // Previsão da agenda (pedido da dona, 08/12/2026): horários marcados nos próximos 30 dias. Só no mês atual.
  let previsao: ReturnType<typeof agruparPrevisao> | null = null;
  if (mes === mesHoje) {
    const { data: pv, error: ePv } = await supabase.rpc("previsao_agenda", { p_salao_id: salao.salaoId });
    if (ePv) console.error("previsao_agenda falhou:", ePv.code);
    const x = pv as { hoje: string; dias: DiaPrevisao[] } | null;
    if (x) previsao = agruparPrevisao(x.dias.map((d) => ({ ...d, valor: n(d.valor), servicos: n(d.servicos), clientes: n(d.clientes) })), x.hoje);
  }

  const atual = p?.meses[p.meses.length - 1];
  const mesAnteriorNome = MESES[Number(somarMes(mes, -1).slice(5, 7)) - 1];
  const fat = n(atual?.faturamento);
  const atend = n(atual?.atendimentos);
  const ticket = atend > 0 ? Math.round(fat / atend) : 0;
  const ticketAnt = p && n(p.anterior.atendimentos) > 0 ? Math.round(n(p.anterior.faturamento) / n(p.anterior.atendimentos)) : 0;
  const novas = n(atual?.novas);
  const clientes = n(atual?.clientes);

  const maiorDia = p ? Math.max(...p.dias_semana.map((d) => n(d.faturamento))) : 0;
  const maiorHora = p ? Math.max(0, ...p.horas.map((h) => n(h.atendimentos))) : 0;
  const horas = p && p.horas.length ? range(Math.min(...p.horas.map((h) => h.hora)), Math.max(...p.horas.map((h) => h.hora))) : [];
  const maiorProf = p?.profissionais[0]?.faturamento ?? 0;
  // Permuta e dívida não são dinheiro que entrou: ficam fora do gráfico e aparecem numa linha à parte.
  const formasDinheiro = p ? p.formas.filter((f) => !FORMAS_SEM_DINHEIRO.includes(f.forma)) : [];
  const semDinheiro = p ? p.formas.filter((f) => FORMAS_SEM_DINHEIRO.includes(f.forma) && n(f.total) > 0) : [];
  const totalFormas = formasDinheiro.reduce((s, f) => s + n(f.total), 0);

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/relatorios" />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-5">
        <Link href="/relatorios" className="text-sm font-medium text-slate-600 hover:underline">
          ‹ Voltar para relatórios
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Painel do negócio</h1>
            <p className="text-sm text-slate-500">Conta pela data do atendimento (comandas fechadas).</p>
          </div>
          <nav className="flex items-center gap-2" aria-label="Mês">
            <Link href={`/relatorios/painel?mes=${somarMes(mes, -1)}`} aria-label="Mês anterior" className="rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 hover:bg-white">
              ‹
            </Link>
            <span className="min-w-36 text-center text-sm font-semibold text-slate-900">{nomeMes(mes).replace(/^./, (c) => c.toUpperCase())}</span>
            {mes < mesHoje ? (
              <Link href={`/relatorios/painel?mes=${somarMes(mes, 1)}`} aria-label="Próximo mês" className="rounded-lg px-3 py-2 text-sm ring-1 ring-slate-300 hover:bg-white">
                ›
              </Link>
            ) : (
              <span className="rounded-lg px-3 py-2 text-sm text-slate-300 ring-1 ring-slate-200">›</span>
            )}
          </nav>
        </div>

        {error && <Mensagem tipo="erro">Não foi possível carregar o painel. Tente de novo.</Mensagem>}

        {p && (
          <>
            {mes === mesHoje && (
              <p className="rounded-xl bg-sky-50 px-4 py-2 text-sm text-sky-900 ring-1 ring-sky-200">
                Este mês ainda não terminou: a comparação é com {mesAnteriorNome} inteiro.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Numero rotulo="Faturamento" valor={formatarReais(fat)}>
                <Variacao atual={fat} anterior={n(p.anterior.faturamento)} mesAnterior={mesAnteriorNome} />
              </Numero>
              <Numero rotulo="Atendimentos" valor={String(atend)}>
                <Variacao atual={atend} anterior={n(p.anterior.atendimentos)} mesAnterior={mesAnteriorNome} />
              </Numero>
              <Numero rotulo="Ticket médio (por atendimento)" valor={formatarReais(ticket)}>
                <Variacao atual={ticket} anterior={ticketAnt} mesAnterior={mesAnteriorNome} />
              </Numero>
              <Numero rotulo="Clientes atendidas" valor={String(clientes)}>
                <p className="text-xs text-slate-600">
                  {novas === 1 ? "1 nova" : `${novas} novas`} · {clientes - novas === 1 ? "1 voltou" : `${clientes - novas} voltaram`}
                </p>
              </Numero>
            </div>

            {pontos && (pontos.fortes.length > 0 || pontos.atencao.length > 0) ? (
              <div className="grid gap-3 md:grid-cols-2">
                <section className={cartao}>
                  <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                    <ThumbsUp aria-hidden className="h-5 w-5 text-emerald-700" /> Pontos fortes
                  </h2>
                  {pontos.fortes.length === 0 ? (
                    <p className="text-sm text-slate-500">Nenhum destaque positivo neste mês.</p>
                  ) : (
                    <ul className="space-y-2 text-sm text-slate-800">
                      {pontos.fortes.map((f) => (
                        <li key={f.texto} className="flex gap-2">
                          <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
                          {f.texto}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section className={cartao}>
                  <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                    <TriangleAlert aria-hidden className="h-5 w-5 text-amber-600" /> Pontos de atenção
                  </h2>
                  {pontos.atencao.length === 0 ? (
                    <p className="text-sm text-slate-500">Nada preocupante neste mês.</p>
                  ) : (
                    <ul className="space-y-3 text-sm text-slate-800">
                      {pontos.atencao.map((f) => (
                        <li key={f.texto} className="flex gap-2">
                          <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span>
                            {f.texto}
                            {f.dica && (
                              <span className="mt-0.5 flex items-start gap-1 text-xs text-slate-600">
                                <Lightbulb aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                                {f.dica}
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {(sumidas ?? 0) >= 5 && (
                    <Link href="/clientes/sumidas" className="block text-sm font-semibold text-blue-600 hover:underline">
                      Ver clientes que sumiram
                    </Link>
                  )}
                </section>
              </div>
            ) : (
              <p className="rounded-xl bg-white px-4 py-3 text-sm text-slate-500 ring-1 ring-slate-200">
                Ainda há pouco movimento neste mês para apontar pontos fortes e de atenção.
              </p>
            )}

            {previsao && (
              <section className={cartao}>
                <div>
                  <h2 className="font-semibold text-slate-900">Previsão da agenda</h2>
                  <p className="text-sm text-slate-500">
                    Valor dos horários já marcados para os próximos 30 dias, pelo preço de cada serviço. É uma previsão: entra no
                    faturamento quando a comanda fecha. Não conta horários cancelados nem faltas.
                  </p>
                </div>
                {previsao.totalServicos === 0 ? (
                  <p className="text-sm text-slate-500">Nenhum horário marcado nos próximos 30 dias.</p>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {previsao.porMes.map((m) => (
                        <div key={m.rotulo} className="rounded-xl bg-blue-50 px-4 py-3 ring-1 ring-blue-100">
                          <p className="text-sm text-blue-900">{m.rotulo}</p>
                          <p className="text-xl font-semibold text-blue-950">{formatarReais(m.valor)}</p>
                          <p className="text-xs text-blue-800">
                            {m.servicos} {m.servicos === 1 ? "serviço marcado" : "serviços marcados"}
                          </p>
                        </div>
                      ))}
                    </div>
                    <Colunas
                      titulo="Próximos 7 dias"
                      rotuloTabela="Dia"
                      pontos={previsao.porDia.map((d) => ({
                        rotulo: d.rotulo,
                        valor: d.valor,
                        texto: `${formatarReais(d.valor)} · ${d.servicos} ${d.servicos === 1 ? "serviço" : "serviços"}`,
                      }))}
                    />
                    <Barras
                      titulo="Por semana"
                      rotuloTabela="Semana"
                      pontos={previsao.porSemana.map((w) => ({
                        rotulo: `${w.rotulo} (${w.de.slice(8, 10)}/${w.de.slice(5, 7)} a ${w.ate.slice(8, 10)}/${w.ate.slice(5, 7)})`,
                        valor: w.valor,
                        texto: `${formatarReais(w.valor)} · ${w.servicos} ${w.servicos === 1 ? "serviço" : "serviços"}`,
                      }))}
                    />
                    <p className="text-sm font-medium text-slate-700">
                      Total dos próximos 30 dias: {formatarReais(previsao.total)} ({previsao.totalServicos} {previsao.totalServicos === 1 ? "serviço" : "serviços"})
                    </p>
                  </>
                )}
              </section>
            )}

            <section className={cartao}>
              <Colunas
                titulo="Faturamento mês a mês"
                rotuloTabela="Mês"
                pontos={p.meses.map((m) => ({ rotulo: curtoMes(m.mes), valor: n(m.faturamento), texto: formatarReais(n(m.faturamento)), destaque: m.mes === mes }))}
              />
            </section>

            <section className={cartao}>
              <Colunas
                titulo="Faturamento por dia da semana"
                rotuloTabela="Dia"
                pontos={p.dias_semana.map((d) => ({
                  rotulo: DIAS[d.dia],
                  valor: n(d.faturamento),
                  texto: `${formatarReais(n(d.faturamento))} · ${n(d.atendimentos)} atend.`,
                  destaque: maiorDia > 0 && n(d.faturamento) === maiorDia,
                }))}
              />
              {maiorDia > 0 && (
                <p className="text-sm text-slate-600">
                  Dia mais forte: <strong className="text-slate-900">{p.dias_semana.filter((d) => n(d.faturamento) === maiorDia).map((d) => DIAS_LONGOS[d.dia]).join(", ")}</strong>.
                </p>
              )}
            </section>

            <section className={cartao}>
              {horas.length === 0 ? (
                <>
                  <h2 className="font-semibold text-slate-900">Horários mais procurados</h2>
                  <p className="text-sm text-slate-500">Nenhum horário marcado na agenda neste mês.</p>
                </>
              ) : (
                <Colunas
                  titulo="Horários mais procurados (agenda)"
                  rotuloTabela="Horário"
                  pontos={horas.map((h) => {
                    const q = n(p.horas.find((x) => x.hora === h)?.atendimentos);
                    return { rotulo: `${h}h`, valor: q, texto: q === 1 ? "1 horário" : `${q} horários`, destaque: q === maiorHora };
                  })}
                />
              )}
            </section>

            <section className={cartao}>
              <h2 className="font-semibold text-slate-900">Faltas e cancelamentos</h2>
              {n(p.agenda.marcados) === 0 ? (
                <p className="text-sm text-slate-500">Nenhum horário na agenda neste mês.</p>
              ) : (
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div>
                    <p className="text-2xl font-semibold text-slate-900">{n(p.agenda.marcados)}</p>
                    <p className="text-xs text-slate-500">horários marcados</p>
                  </div>
                  <div>
                    <p className="text-2xl font-semibold text-slate-900">{pct(n(p.agenda.faltas), n(p.agenda.marcados))}%</p>
                    <p className="text-xs text-slate-500">faltas ({n(p.agenda.faltas)})</p>
                  </div>
                  <div>
                    <p className="text-2xl font-semibold text-slate-900">{pct(n(p.agenda.cancelados), n(p.agenda.marcados))}%</p>
                    <p className="text-xs text-slate-500">cancelados ({n(p.agenda.cancelados)})</p>
                  </div>
                </div>
              )}
            </section>

            <section className={cartao}>
              <Barras
                titulo="Faturamento por profissional"
                rotuloTabela="Profissional"
                pontos={p.profissionais.map((x) => ({
                  rotulo: x.nome,
                  valor: n(x.faturamento),
                  texto: `${formatarReais(n(x.faturamento))} · ${n(x.atendimentos)} atend.`,
                  destaque: n(x.faturamento) === n(maiorProf),
                }))}
              />
            </section>

            <section className={cartao}>
              <Barras
                titulo="Recebido por forma de pagamento"
                rotuloTabela="Forma"
                pontos={formasDinheiro.map((f) => ({
                  rotulo: NOME_FORMA[f.forma] ?? f.forma,
                  valor: n(f.total),
                  texto: `${formatarReais(n(f.total))} · ${pct(n(f.total), totalFormas)}%`,
                }))}
              />
              <p className="text-xs text-slate-500">Esta parte conta pelo dia em que o dinheiro entrou.</p>
              {semDinheiro.length > 0 && (
                <p className="text-sm text-slate-600">
                  Sem entrada de dinheiro: {semDinheiro.map((f) => `${NOME_FORMA[f.forma]} ${formatarReais(n(f.total))}`).join(" · ")}.
                </p>
              )}
            </section>

            <section className={cartao}>
              <h2 className="font-semibold text-slate-900">Serviços e produtos mais vendidos</h2>
              {p.servicos.filter((s) => n(s.faturamento) > 0).length === 0 ? (
                <p className="text-sm text-slate-500">Nada vendido neste mês.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs text-slate-500">
                      <th className="py-1 font-medium">Item</th>
                      <th className="py-1 text-right font-medium">Qtd.</th>
                      <th className="py-1 text-right font-medium">Faturamento</th>
                      <th className="py-1 text-right font-medium">vs {mesAnteriorNome}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {p.servicos
                      .filter((s) => n(s.faturamento) > 0)
                      .slice(0, 15)
                      .map((s) => {
                        const ant = n(s.faturamento_anterior);
                        const v = ant > 0 ? Math.round(((n(s.faturamento) - ant) / ant) * 100) : null;
                        return (
                          <tr key={`${s.tipo}-${s.nome}`}>
                            <td className="py-1.5 text-slate-800">
                              {s.nome}
                              {s.tipo === "produto" && <span className="text-xs text-slate-500"> (produto)</span>}
                            </td>
                            <td className="py-1.5 text-right text-slate-700">{n(s.quantidade)}</td>
                            <td className="py-1.5 text-right text-slate-900">{formatarReais(n(s.faturamento))}</td>
                            <td className={`py-1.5 text-right text-xs font-medium ${v === null ? "text-slate-500" : v > 0 ? "text-emerald-700" : v < 0 ? "text-red-700" : "text-slate-600"}`}>
                              {v === null ? "novo" : v > 0 ? `↑ ${v}%` : v < 0 ? `↓ ${Math.abs(v)}%` : "="}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}
              {p.servicos.some((s) => n(s.faturamento) === 0 && n(s.faturamento_anterior) > 0) && (
                <p className="text-sm text-slate-600">
                  Vendidos em {mesAnteriorNome} e não neste mês:{" "}
                  {p.servicos
                    .filter((s) => n(s.faturamento) === 0 && n(s.faturamento_anterior) > 0)
                    .map((s) => s.nome)
                    .join(", ")}
                  .
                </p>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function range(a: number, b: number) {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

