import { Ban, CheckCircle2, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import {
  dataPorExtenso,
  dataValida,
  distribuirLadoALado,
  faixaDaGrade,
  hojeBrasilia,
  minutosNoDia,
  minutosParaHora,
  NOME_SITUACAO,
  PASSO_GRADE_MIN,
  somarDias,
} from "@/lib/agenda";
import { formatarReais } from "@/lib/dinheiro";
import { buscarAgendaDoDia, type BloqueioAgenda, type Coluna, type ItemAgenda } from "@/lib/agenda-dados";
import { exigirSalao } from "@/lib/sessao";
import SeletorData from "./seletor-data";

export const metadata: Metadata = { title: "Agenda | KBLO360" };

export default function PaginaAgenda({ searchParams }: PageProps<"/agenda">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Agenda searchParams={searchParams} />
    </Suspense>
  );
}

const ALTURA_BLOCO = 48; // pixels por bloco de 30 minutos
const PX_POR_MIN = ALTURA_BLOCO / PASSO_GRADE_MIN;

/** Cores por situação (fundo claro + faixa à esquerda), com a legenda na tela. */
const COR: Record<string, { fundo: string; faixa: string; texto: string }> = {
  agendado: { fundo: "bg-cyan-50", faixa: "border-cyan-500", texto: "text-cyan-900" },
  confirmado: { fundo: "bg-emerald-50", faixa: "border-emerald-500", texto: "text-emerald-900" },
  chegou: { fundo: "bg-amber-50", faixa: "border-amber-500", texto: "text-amber-900" },
  concluido: { fundo: "bg-blue-200", faixa: "border-blue-600", texto: "text-blue-950" }, // azul do logo, mais suave (pedido da dona, 07/12/2026)
  faltou: { fundo: "bg-red-50", faixa: "border-red-400", texto: "text-red-900" },
};
/** Comanda fechada pinta o horário com a cor de concluído (azul do logo), mesmo sem marcar "Concluído". */
/** Etiqueta dos horários que a cliente marcou pelo link (e se ainda aguarda o salão aceitar). */
function MarcaOnline({ pendente }: { pendente: boolean }) {
  return (
    <span
      className={`ml-1 inline-block rounded px-1 align-middle text-[10px] font-semibold uppercase leading-4 ${
        pendente ? "bg-amber-200 text-amber-900" : "bg-white/70 text-slate-700"
      }`}
    >
      {pendente ? "Aguardando" : "Link"}
    </span>
  );
}

const corDo = (i: ItemAgenda) => (i.comandaFechada ? COR.concluido : (COR[i.situacao] ?? COR.agendado));
const AVATAR = ["bg-blue-100 text-blue-700", "bg-teal-100 text-teal-800", "bg-violet-100 text-violet-800", "bg-amber-100 text-amber-800", "bg-sky-100 text-sky-800"];

async function Agenda({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { supabase, salao } = await exigirSalao();

  const hoje = hojeBrasilia();
  const data = typeof sp.data === "string" && dataValida(sp.data) ? sp.data : hoje;
  const { colunas, itens, bloqueios, salaoFechado } = await buscarAgendaDoDia(supabase, salao.salaoId, data);

  const agora = data === hoje ? minutosNoDia(new Date().toISOString(), data) : null;
  const faixa = faixaDaGrade(
    colunas.flatMap((c) => (c.expediente ? [c.expediente] : [])),
    [...itens, ...bloqueios.filter((b) => b.profissionalId)].map((x) => ({ inicio: x.inicio, fim: x.fim })),
  );
  const escolhida = colunas.find((c) => c.id === sp.prof) ?? colunas[0];
  const podeMarcar = salao.perfil !== "assistente" && colunas.length > 0;
  const extraProf = escolhida && colunas.length > 1 ? `&prof=${escolhida.id}` : "";

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/agenda" />

      <main className="flex-1 space-y-4 px-4 py-5 md:px-6">
        {/* Voltou de uma comanda fechada (pedido da dona, 11/12/2026). */}
        {sp.fechou === "1" && (
          <p role="status" className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 ring-1 ring-emerald-200">
            <CheckCircle2 aria-hidden className="h-5 w-5 shrink-0 text-emerald-700" />
            Comanda fechada.
            {typeof sp.troco === "string" && /^\d{1,9}$/.test(sp.troco) && Number(sp.troco) > 0 && (
              <span className="font-semibold">Troco: {formatarReais(Number(sp.troco))}</span>
            )}
          </p>
        )}
        {/* Barra do dia (pedido da dona, 07/12/2026): botões à esquerda, o dia com as setas à direita. */}
        <div className="flex flex-wrap items-center gap-2">
          {podeMarcar && (
            <Link
              href={`/agenda/novo?data=${data}${escolhida ? `&prof=${escolhida.id}` : ""}`}
              className="hidden items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 md:flex"
            >
              <Plus aria-hidden className="h-4 w-4" /> Novo horário
            </Link>
          )}
          <Link
            href={`/agenda/bloqueios?data=${data}${escolhida ? `&prof=${escolhida.id}` : ""}`}
            className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-white"
          >
            <Ban aria-hidden className="h-4 w-4" /> Bloqueios
          </Link>
          <SeletorData data={data} extra={extraProf} />
          {data !== hoje && (
            <Link href={`/agenda${extraProf ? `?${extraProf.slice(1)}` : ""}`} className="rounded-lg px-3 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-white">
              Hoje
            </Link>
          )}
          <span className="flex-1" />
          <Link href={`/agenda?data=${somarDias(data, -1)}${extraProf}`} aria-label="Dia anterior" className="rounded-lg p-2 ring-1 ring-slate-300 hover:bg-white">
            <ChevronLeft aria-hidden className="h-4 w-4" />
          </Link>
          <h1 className="min-w-0 px-1 text-lg font-semibold text-slate-900">{maiusculaInicial(dataPorExtenso(data))}</h1>
          <Link href={`/agenda?data=${somarDias(data, 1)}${extraProf}`} aria-label="Próximo dia" className="rounded-lg p-2 ring-1 ring-slate-300 hover:bg-white">
            <ChevronRight aria-hidden className="h-4 w-4" />
          </Link>
        </div>

        {/* Legenda */}
        <ul className="flex flex-wrap gap-2 text-xs" aria-label="Legenda das cores">
          {Object.entries(COR).map(([s, c]) => (
            <li key={s} className={`rounded-md border-l-4 px-2 py-1 ${c.fundo} ${c.faixa} ${c.texto}`}>
              {s === "concluido" ? "Concluído / comanda fechada" : NOME_SITUACAO[s]}
            </li>
          ))}
        </ul>

        {colunas.length === 0 ? (
          <SemColunas perfil={salao.perfil} />
        ) : (
          <>
            {salaoFechado && colunas.every((c) => !c.expediente) && (
              <p className="rounded-lg bg-white px-4 py-3 text-sm text-slate-600 ring-1 ring-slate-200">
                O salão está fechado neste dia. Os horários de funcionamento ficam em Configurações.
              </p>
            )}
            <GradeComputador colunas={colunas} itens={itens} bloqueios={bloqueios} faixa={faixa} agora={agora} data={data} podeMarcar={podeMarcar} />
            <ListaCelular colunas={colunas} escolhida={escolhida} itens={itens} bloqueios={bloqueios} agora={agora} data={data} />
            {podeMarcar && (
              <Link
                href={`/agenda/novo?data=${data}${escolhida ? `&prof=${escolhida.id}` : ""}`}
                aria-label="Novo horário"
                className="fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg hover:bg-blue-700 md:hidden"
              >
                <Plus aria-hidden className="h-7 w-7" />
              </Link>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function SemColunas({ perfil }: { perfil: string }) {
  return (
    <section className="rounded-2xl bg-white p-6 text-slate-600 shadow-sm ring-1 ring-slate-200">
      {perfil === "dono"
        ? "Ninguém cadastrado em Quem atende ainda. Cadastre os profissionais (e você, se atende) para a agenda ganhar as colunas."
        : perfil === "profissional"
          ? "Sua conta ainda não está ligada a um cadastro em Quem atende. Peça ao gestor do salão para fazer essa ligação."
          : perfil === "assistente"
            ? "O gestor do salão ainda não escolheu quais profissionais você ajuda."
            : "Ninguém cadastrado em Quem atende ainda."}
    </section>
  );
}

const iniciais = (nome: string) =>
  nome
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

/** Modelo A: colunas por profissional, grade de 30 minutos. */
function GradeComputador({
  colunas,
  itens,
  bloqueios,
  faixa,
  agora,
  data,
  podeMarcar,
}: {
  colunas: Coluna[];
  itens: ItemAgenda[];
  bloqueios: BloqueioAgenda[];
  faixa: { inicio: number; fim: number };
  agora: number | null;
  data: string;
  podeMarcar: boolean;
}) {
  const linhas = Array.from({ length: (faixa.fim - faixa.inicio) / PASSO_GRADE_MIN }, (_, i) => faixa.inicio + i * PASSO_GRADE_MIN);
  const altura = linhas.length * ALTURA_BLOCO;
  const topo = (min: number) => (Math.max(min, faixa.inicio) - faixa.inicio) * PX_POR_MIN;
  const tamanho = (ini: number, fim: number) => Math.max(14, (Math.min(fim, faixa.fim) - Math.max(ini, faixa.inicio)) * PX_POR_MIN);

  return (
    <section className="hidden overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200 md:block">
      <div className="min-w-max" style={{ display: "grid", gridTemplateColumns: `3.5rem repeat(${colunas.length}, minmax(11rem, 1fr))` }}>
        {/* cabeçalho das colunas */}
        <div className="sticky left-0 z-10 border-b border-slate-200 bg-white" />
        {colunas.map((c, i) => (
          <div key={c.id} className="flex items-center gap-2 border-b border-l border-slate-200 px-3 py-2.5">
            {c.foto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.foto} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
            ) : (
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${AVATAR[i % AVATAR.length]}`}>
                {iniciais(c.nome)}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-slate-900">{c.nome}</span>
              <span className="block text-xs text-slate-500">
                {c.expediente ? `${minutosParaHora(c.expediente.abre)}–${minutosParaHora(c.expediente.fecha)}` : "Folga"}
              </span>
            </span>
          </div>
        ))}

        {/* horários */}
        <div className="sticky left-0 z-10 bg-white" style={{ height: altura }}>
          {linhas.map((m) => (
            <div key={m} className="border-t border-slate-100 pr-2 text-right text-[11px] text-slate-400" style={{ height: ALTURA_BLOCO }}>
              {m % 60 === 0 ? minutosParaHora(m) : ""}
            </div>
          ))}
        </div>

        {/* colunas */}
        {colunas.map((c) => {
          const meus = itens.filter((i) => i.profissionalId === c.id);
          const lado = distribuirLadoALado(meus);
          const meusBloqueios = bloqueios.filter((b) => b.profissionalId === c.id || b.profissionalId === null);
          return (
            <div key={c.id} className="relative border-l border-slate-200" style={{ height: altura }}>
              {linhas.map((m) =>
                podeMarcar ? (
                  <Link
                    key={m}
                    href={`/agenda/novo?data=${data}&prof=${c.id}&hora=${minutosParaHora(m)}`}
                    aria-label={`Marcar com ${c.nome} às ${minutosParaHora(m)}`}
                    className={`group block border-t ${m % 60 === 0 ? "border-slate-200" : "border-slate-100"} hover:bg-blue-50`}
                    style={{ height: ALTURA_BLOCO }}
                  >
                    <span className="hidden px-2 pt-1 text-[11px] font-medium text-blue-600 group-hover:block">+ {minutosParaHora(m)}</span>
                  </Link>
                ) : (
                  <div key={m} className={`border-t ${m % 60 === 0 ? "border-slate-200" : "border-slate-100"}`} style={{ height: ALTURA_BLOCO }} />
                ),
              )}

              {/* fora do expediente */}
              {(c.expediente ? [[faixa.inicio, c.expediente.abre], [c.expediente.fecha, faixa.fim]] : [[faixa.inicio, faixa.fim]])
                .filter(([a, b]) => b > a)
                .map(([a, b]) => (
                  <div key={`fora-${a}`} aria-hidden className="pointer-events-none absolute inset-x-0 bg-slate-100/70" style={{ top: topo(a), height: tamanho(a, b) }} />
                ))}

              {/* bloqueios */}
              {meusBloqueios.map((b) => (
                <Link
                  key={b.id}
                  href={`/agenda/bloqueios?data=${data}`}
                  className="absolute inset-x-1 z-[4] overflow-hidden rounded-md px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-300 hover:ring-slate-500"
                  style={{
                    top: topo(b.inicio),
                    height: tamanho(b.inicio, b.fim),
                    backgroundImage: "repeating-linear-gradient(45deg, #f5f5f4 0 6px, #ffffff 6px 12px)",
                  }}
                >
                  {b.profissionalId === null ? "Feriado" : "Bloqueado"}
                  {b.motivo ? ` · ${b.motivo}` : ""}
                </Link>
              ))}

              {/* horários marcados */}
              {meus.map((i) => {
                const pos = lado.get(i.id)!;
                const cor = corDo(i);
                const largura = 100 / pos.faixas;
                return (
                  <Link
                    key={i.id}
                    href={`/agenda/horario/${i.agendamentoId}?data=${data}`}
                    title={`${minutosParaHora(i.inicio)}–${minutosParaHora(i.fim)} · ${i.cliente ?? "Cliente"} · ${i.servico} · ${i.comandaFechada ? "Comanda fechada" : NOME_SITUACAO[i.situacao]}${i.online ? " · Pelo link" : ""}${i.pendente ? " · Aguardando confirmação" : ""}`}
                    className={`absolute z-[5] block overflow-hidden border-l-4 px-2 py-1 text-xs leading-snug hover:brightness-95 ${cor.fundo} ${cor.faixa} ${cor.texto}`}
                    style={{
                      top: topo(i.inicio) + 1,
                      height: tamanho(i.inicio, i.fim) - 2,
                      left: `calc(${pos.faixa * largura}% + 2px)`,
                      width: `calc(${largura}% - 4px)`,
                    }}
                  >
                    <span className="font-semibold">{minutosParaHora(i.inicio)}</span> {i.cliente ?? "Cliente"}
                    {i.online && <MarcaOnline pendente={i.pendente} />}
                    <span className="block truncate opacity-80">{i.servico}</span>
                  </Link>
                );
              })}

              {/* agora */}
              {agora !== null && agora >= faixa.inicio && agora <= faixa.fim && (
                <div aria-hidden className="absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: topo(agora) }} />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Modelo C: no celular, uma profissional por vez, em lista. */
function ListaCelular({
  colunas,
  escolhida,
  itens,
  bloqueios,
  agora,
  data,
}: {
  colunas: Coluna[];
  escolhida: Coluna | undefined;
  itens: ItemAgenda[];
  bloqueios: BloqueioAgenda[];
  agora: number | null;
  data: string;
}) {
  if (!escolhida) return null;
  type Linha = { min: number; tipo: "item"; item: ItemAgenda } | { min: number; tipo: "bloqueio"; bloqueio: BloqueioAgenda } | { min: number; tipo: "agora" };
  const linhas: Linha[] = [
    ...itens.filter((i) => i.profissionalId === escolhida.id).map((i) => ({ min: i.inicio, tipo: "item" as const, item: i })),
    ...bloqueios
      .filter((b) => b.profissionalId === escolhida.id || b.profissionalId === null)
      .map((b) => ({ min: b.inicio, tipo: "bloqueio" as const, bloqueio: b })),
    ...(agora !== null ? [{ min: agora, tipo: "agora" as const }] : []),
  ].sort((a, b) => a.min - b.min);

  return (
    <section className="space-y-3 md:hidden">
      {colunas.length > 1 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {colunas.map((c) => (
            <Link
              key={c.id}
              href={`/agenda?data=${data}&prof=${c.id}`}
              aria-current={c.id === escolhida.id ? "true" : undefined}
              className={`flex shrink-0 items-center gap-2 rounded-full py-2 text-sm font-medium ${c.foto ? "pl-1.5 pr-4" : "px-4"} ${
                c.id === escolhida.id ? "bg-blue-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-300"
              }`}
            >
              {c.foto && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.foto} alt="" className="h-6 w-6 rounded-full object-cover" />
              )}
              {c.nome}
            </Link>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500">
        {escolhida.expediente
          ? `Expediente de ${escolhida.nome}: ${minutosParaHora(escolhida.expediente.abre)} às ${minutosParaHora(escolhida.expediente.fecha)}`
          : `${escolhida.nome} não trabalha neste dia.`}
      </p>
      {linhas.filter((l) => l.tipo !== "agora").length === 0 ? (
        <p className="rounded-2xl bg-white px-4 py-6 text-center text-sm text-slate-500 ring-1 ring-slate-200">Nenhum horário marcado.</p>
      ) : (
        <ul className="space-y-2">
          {linhas.map((l) =>
            l.tipo === "agora" ? (
              <li key="agora" className="flex items-center gap-3" aria-label="Agora">
                <span className="w-12 text-right text-xs font-semibold text-red-600">{minutosParaHora(l.min)}</span>
                <span className="flex-1 border-t-2 border-red-500" />
              </li>
            ) : l.tipo === "bloqueio" ? (
              <li key={l.bloqueio.id} className="flex gap-3">
                <span className="w-12 pt-3 text-right text-xs text-slate-400">{minutosParaHora(l.min)}</span>
                <Link
                  href={`/agenda/bloqueios?data=${data}`}
                  className="flex-1 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-3 text-sm text-slate-500 hover:border-slate-500"
                >
                  {l.bloqueio.profissionalId === null ? "Feriado" : "Bloqueado"}
                  {l.bloqueio.inicio <= 0 && l.bloqueio.fim >= 24 * 60 ? " o dia todo" : ` até ${minutosParaHora(l.bloqueio.fim)}`}
                  {l.bloqueio.motivo ? ` · ${l.bloqueio.motivo}` : ""}
                </Link>
              </li>
            ) : (
              <li key={l.item.id} className="flex gap-3">
                <span className="w-12 pt-3 text-right text-xs text-slate-400">{minutosParaHora(l.min)}</span>
                <Link
                  href={`/agenda/horario/${l.item.agendamentoId}?data=${data}`}
                  className={`block flex-1 rounded-xl border-l-4 px-4 py-3 ${corDo(l.item).fundo} ${corDo(l.item).faixa} ${corDo(l.item).texto}`}
                >
                  <p className="text-sm font-semibold">
                    {l.item.cliente ?? "Cliente"} {l.item.online && <MarcaOnline pendente={l.item.pendente} />}
                  </p>
                  <p className="text-sm opacity-80">
                    {l.item.servico} · até {minutosParaHora(l.item.fim)}
                  </p>
                  <p className="mt-1 text-xs font-medium">{l.item.comandaFechada ? "Comanda fechada" : NOME_SITUACAO[l.item.situacao]}</p>
                </Link>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

const maiusculaInicial = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
