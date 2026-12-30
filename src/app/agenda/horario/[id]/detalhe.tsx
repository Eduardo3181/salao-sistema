"use client";

import { CalendarClock, MessageCircle, Receipt, Repeat, UserRound, X } from "lucide-react";
import { CampoDuracao } from "@/components/campo-duracao";
import { CampoHora } from "@/components/campo-hora";
import { abrirComandaDoAgendamento } from "@/app/comandas/acoes";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Mensagem } from "@/components/ui";
import { lerHora, minutosParaHora, NOME_SITUACAO } from "@/lib/agenda";
import { formatarReais } from "@/lib/dinheiro";
import { aceitarPedidoOnline, avisosDaMarcacao, excluirSerieAPartir, mudarSituacao, prepararMensagem, remarcar, retirarServico, type MotivoCancelamento, type Situacao } from "../../acoes";

const NOME_REPETICAO: Record<string, string> = { semanal: "toda semana", quinzenal: "a cada 15 dias", mensal: "todo mês (a cada 4 semanas)" };

type ItemDetalhe = {
  id: string;
  servico: string;
  profissionalId: string;
  profissional: string;
  podemFazer: { id: string; nome: string }[]; // profissionais que fazem este serviço
  data: string;
  inicio: number;
  duracao: number;
  precoCentavos: number;
};

type Props = {
  agendamentoId: string;
  situacao: string;
  online: boolean; // a cliente marcou pelo link
  pendente: boolean; // pedido do link aguardando o salão aceitar
  motivo: string | null;
  cliente: string;
  clienteHref: string | null;
  whatsapp: string | null;
  itens: ItemDetalhe[];
  podeMexer: boolean;
  podeRemarcar: boolean;
  podeTrocarProfissional: boolean;
  exigirMotivo: boolean;
  voltarData: string;
  comandaId: string | null; // comanda ativa deste agendamento, se houver
  serie?: { repeticao: string; proximos: number } | null; // faz parte de uma repetição
};

const SITUACOES: { valor: Situacao; cor: string }[] = [
  { valor: "agendado", cor: "bg-sky-50 text-sky-900 ring-sky-300" },
  { valor: "confirmado", cor: "bg-emerald-50 text-emerald-900 ring-emerald-300" },
  { valor: "chegou", cor: "bg-amber-50 text-amber-900 ring-amber-300" },
  { valor: "concluido", cor: "bg-blue-200 text-blue-950 ring-blue-600" },
  { valor: "faltou", cor: "bg-red-50 text-red-900 ring-red-300" },
];
const MOTIVOS: { valor: MotivoCancelamento; rotulo: string }[] = [
  { valor: "cliente_desmarcou", rotulo: "Cliente desmarcou" },
  { valor: "salao_desmarcou", rotulo: "Salão desmarcou" },
  { valor: "outro", rotulo: "Outro motivo" },
];
const campo =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";

export default function Detalhe(p: Props) {
  const router = useRouter();
  const [erro, setErro] = useState("");
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState<MotivoCancelamento | null>(null);
  const [quais, setQuais] = useState<"este" | "proximos">("este");
  const [remarcando, setRemarcando] = useState<string | null>(null);
  const [retirando, setRetirando] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  const cancelado = p.situacao === "cancelado";
  const encerrado = cancelado || p.situacao === "concluido" || p.situacao === "faltou";

  function excluirSerie(m: MotivoCancelamento | null) {
    setErro("");
    iniciar(async () => {
      const r = await excluirSerieAPartir(p.agendamentoId, m);
      if (!r.ok) return setErro(r.erro);
      router.push(`/agenda?data=${p.voltarData}`);
      router.refresh();
    });
  }

  function retirar(itemId: string) {
    setErro("");
    iniciar(async () => {
      const r = await retirarServico(itemId);
      setRetirando(null);
      if (!r.ok) return setErro(r.erro);
      router.refresh();
    });
  }

  function trocarSituacao(s: Situacao, m: MotivoCancelamento | null = null) {
    setErro("");
    iniciar(async () => {
      const r = await mudarSituacao(p.agendamentoId, s, m);
      if (!r.ok) return setErro(r.erro);
      if (s === "cancelado") router.push(`/agenda?data=${p.voltarData}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {p.pendente && !encerrado && (
        <section className="space-y-3 rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
          <p className="text-sm text-amber-900">
            <strong>Pedido aguardando confirmação.</strong> O horário já está reservado. Confira e aceite; se quiser, avise a cliente pelo
            WhatsApp. Para recusar, cancele o horário.
          </p>
          {p.podeMexer && (
            <button
              type="button"
              disabled={enviando}
              onClick={() =>
                iniciar(async () => {
                  setErro("");
                  const r = await aceitarPedidoOnline(p.agendamentoId);
                  if (!r.ok) return setErro(r.erro);
                  router.refresh();
                })
              }
              className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Aceitar pedido
            </button>
          )}
        </section>
      )}
      <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              {p.clienteHref ? <Link href={p.clienteHref} className="hover:underline">{p.cliente}</Link> : p.cliente}
            </h1>
            <p className="text-sm text-slate-500">
              {NOME_SITUACAO[p.situacao]}
              {cancelado && p.motivo && ` · ${MOTIVOS.find((m) => m.valor === p.motivo)?.rotulo.toLowerCase()}`}
            </p>
            {p.online && <p className="mt-1 text-sm font-medium text-slate-700">Marcado pela cliente no link</p>}
            {p.serie && (
              <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-blue-800">
                <Repeat aria-hidden className="h-4 w-4" /> Repete {NOME_REPETICAO[p.serie.repeticao] ?? ""}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {/* Ficha da cliente: histórico, crédito/débito e anotações (pedido da dona, 08/12/2026) */}
          {p.clienteHref && (
            <Link href={p.clienteHref} className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-blue-800 ring-1 ring-blue-300 hover:bg-blue-50">
              <UserRound aria-hidden className="h-4 w-4" /> Ficha da cliente
            </Link>
          )}
          {p.whatsapp && (
            <a href={p.whatsapp} target="_blank" rel="noopener noreferrer" className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50">
              <MessageCircle aria-hidden className="h-4 w-4" /> WhatsApp
            </a>
          )}
          </div>
        </div>
        {p.whatsapp && !encerrado && !p.pendente && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-emerald-50/60 px-3 py-2.5 ring-1 ring-emerald-200">
            <span className="text-sm text-slate-700">Mensagem pronta:</span>
            {(["confirmacao", "lembrete"] as const).map((tipo) => (
              <button
                key={tipo}
                type="button"
                disabled={enviando}
                onClick={() => {
                  // Abre a aba já no clique (senão o celular bloqueia) e depois coloca o endereço do WhatsApp.
                  const aba = window.open("", "_blank");
                  iniciar(async () => {
                    setErro("");
                    const r = await prepararMensagem(p.agendamentoId, tipo);
                    if (r.ok) {
                      if (aba) {
                        aba.opener = null;
                        aba.location.href = r.dados.url;
                      }
                      else window.location.href = r.dados.url;
                    } else {
                      aba?.close();
                      setErro(r.erro);
                    }
                  });
                }}
                className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
              >
                <MessageCircle aria-hidden className="h-4 w-4" /> {tipo === "confirmacao" ? "Enviar confirmação" : "Enviar lembrete"}
              </button>
            ))}
          </div>
        )}
        {erro && <Mensagem tipo="erro">{erro}</Mensagem>}

        <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
          {p.itens.map((it) => (
            <li key={it.id} className="space-y-3 px-4 py-3">
              <div className="flex items-start justify-between gap-3 text-sm">
                <span>
                  <span className="font-semibold text-slate-900">
                    {it.data.split("-").reverse().slice(0, 2).join("/")} · {minutosParaHora(it.inicio)}–{minutosParaHora(it.inicio + it.duracao)}
                  </span>
                  <span className="block text-slate-800">{it.servico}</span>
                  <span className="block text-slate-500">com {it.profissional}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-2">
                  <span className="text-slate-700">{formatarReais(it.precoCentavos)}</span>
                  {p.podeRemarcar && !encerrado && remarcando !== it.id && (
                    <button type="button" onClick={() => { setRetirando(null); setRemarcando(it.id); }} className="flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline">
                      <CalendarClock aria-hidden className="h-3.5 w-3.5" /> Remarcar
                    </button>
                  )}
                  {/* Retirar só este serviço (pedido da dona, 29/12/2026). Com um serviço só, vale o "Excluir horário". */}
                  {p.podeMexer && !encerrado && p.itens.length > 1 && retirando !== it.id && (
                    <button type="button" onClick={() => { setRemarcando(null); setRetirando(it.id); }} className="flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline">
                      <X aria-hidden className="h-3.5 w-3.5" /> Retirar
                    </button>
                  )}
                </span>
              </div>
              {retirando === it.id && (
                <div className="space-y-3 rounded-xl bg-red-50 p-4 ring-1 ring-red-200">
                  <p className="font-semibold text-red-900">Retirar {it.servico} deste horário?</p>
                  <p className="text-sm text-red-900">
                    {p.itens.length === 2 ? "O outro serviço continua marcado" : "Os outros serviços continuam marcados"} no mesmo horário.
                    {p.serie && " A retirada vale só para este dia, não para as repetições."}
                  </p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setRetirando(null)} className="rounded-lg px-4 py-2.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-white">
                      Voltar
                    </button>
                    <button type="button" disabled={enviando} onClick={() => retirar(it.id)} className="rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">
                      {enviando ? "Retirando..." : "Retirar serviço"}
                    </button>
                  </div>
                </div>
              )}
              {remarcando === it.id && (
                <Remarcar
                  item={it}
                  profissionais={it.podemFazer}
                  podeTrocarProfissional={p.podeTrocarProfissional}
                  aoFechar={() => setRemarcando(null)}
                  aoSalvar={(data) => {
                    setRemarcando(null);
                    router.push(`/agenda/horario/${p.agendamentoId}?data=${data}`);
                    router.refresh();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      </section>

      {p.comandaId ? (
        <Link
          href={`/comandas/${p.comandaId}`}
          className="flex items-center justify-center gap-2 rounded-2xl bg-white px-5 py-4 text-base font-semibold text-blue-700 shadow-sm ring-1 ring-slate-200 hover:bg-blue-50"
        >
          <Receipt aria-hidden className="h-5 w-5" /> Ver comanda
        </Link>
      ) : (
        p.podeMexer &&
        !cancelado &&
        p.situacao !== "faltou" && (
          <button
            type="button"
            disabled={enviando}
            onClick={() => {
              setErro("");
              iniciar(async () => {
                const r = await abrirComandaDoAgendamento(p.agendamentoId);
                if (!r.ok) return setErro(r.erro);
                router.push(`/comandas/${r.dados}`);
              });
            }}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white px-5 py-4 text-base font-semibold text-blue-700 shadow-sm ring-1 ring-slate-200 hover:bg-blue-50 disabled:opacity-50"
          >
            <Receipt aria-hidden className="h-5 w-5" /> Abrir comanda
          </button>
        )
      )}

      {p.podeMexer && (
        <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <h2 className="font-semibold text-slate-900">Situação</h2>
          <div className="flex flex-wrap gap-2">
            {SITUACOES.map((s) => {
              const atual = p.situacao === s.valor;
              return (
                <button
                  key={s.valor}
                  type="button"
                  disabled={enviando || atual}
                  aria-pressed={atual}
                  onClick={() => trocarSituacao(s.valor)}
                  className={`rounded-lg px-4 py-2.5 text-sm font-medium ring-1 ${atual ? `${s.cor} ring-2` : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"}`}
                >
                  {NOME_SITUACAO[s.valor]}
                </button>
              );
            })}
          </div>
          {cancelado && <p className="text-sm text-slate-500">Horário excluído da agenda. Para trazer de volta, escolha outra situação acima.</p>}

          {!cancelado &&
            (cancelando ? (
              <div className="space-y-3 rounded-xl bg-red-50 p-4 ring-1 ring-red-200">
                <p className="font-semibold text-red-900">Excluir este horário da agenda?</p>
                <p className="text-sm text-red-900">O horário fica livre para outra cliente. O registro continua guardado no histórico.</p>
                {p.serie && p.serie.proximos > 1 && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-red-900">Este horário se repete. Excluir:</legend>
                    <label className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="radio" name="quais" checked={quais === "este"} onChange={() => setQuais("este")} className="h-4 w-4 accent-blue-600" />
                      Só este
                    </label>
                    <label className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="radio" name="quais" checked={quais === "proximos"} onChange={() => setQuais("proximos")} className="h-4 w-4 accent-blue-600" />
                      Este e os próximos ({p.serie.proximos} horários)
                    </label>
                  </fieldset>
                )}
                {p.exigirMotivo && (
                <fieldset className="space-y-2">
                  <legend className="text-sm text-red-900">Motivo</legend>
                  {MOTIVOS.map((m) => (
                    <label key={m.valor} className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="radio" name="motivo" checked={motivo === m.valor} onChange={() => setMotivo(m.valor)} className="h-4 w-4 accent-blue-600" />
                      {m.rotulo}
                    </label>
                  ))}
                </fieldset>
                )}
                <div className="flex gap-2">
                  <button type="button" onClick={() => setCancelando(false)} className="rounded-lg px-4 py-2.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-white">
                    Voltar
                  </button>
                  <button
                    type="button"
                    disabled={enviando || (p.exigirMotivo && !motivo)}
                    onClick={() => (quais === "proximos" && p.serie ? excluirSerie(motivo) : trocarSituacao("cancelado", motivo))}
                    className="rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                  >
                    {enviando ? "Excluindo..." : quais === "proximos" && p.serie ? `Excluir ${p.serie.proximos} horários` : "Excluir horário"}
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setCancelando(true)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-base font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-50">
                <X aria-hidden className="h-5 w-5" /> Excluir horário
              </button>
            ))}
        </section>
      )}
      {!p.podeMexer && p.podeRemarcar && (
        <p className="text-sm text-slate-500">
          Este agendamento tem serviço com outra profissional. A situação e o cancelamento ficam com a recepção ou o gestor.
        </p>
      )}
    </div>
  );
}

function Remarcar({
  item,
  profissionais,
  podeTrocarProfissional,
  aoFechar,
  aoSalvar,
}: {
  item: ItemDetalhe;
  profissionais: { id: string; nome: string }[];
  podeTrocarProfissional: boolean;
  aoFechar: () => void;
  aoSalvar: (data: string) => void;
}) {
  const [data, setData] = useState(item.data);
  const [inicio, setInicio] = useState(item.inicio);
  const [duracao, setDuracao] = useState(item.duracao);
  const [prof, setProf] = useState(item.profissionalId);
  const [avisos, setAvisos] = useState<string[] | null>(null);
  const [ciente, setCiente] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, iniciar] = useTransition();

  // Qualquer mudança no formulário pede nova conferência da agenda.
  const mudou = (f: () => void) => {
    f();
    setAvisos(null);
    setCiente(false);
  };

  return (
    <div className="space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm text-slate-700">Dia</span>
          <input type="date" value={data} onChange={(e) => e.target.value && mudou(() => setData(e.target.value))} className={`${campo} mt-1`} />
        </label>
        <CampoHora
          rotulo="Começa às"
          valor={minutosParaHora(inicio)}
          aoMudar={(h) => {
            const m = lerHora(h);
            if (m !== null) mudou(() => setInicio(m));
          }}
          className={campo}
        />
        <label className="block">
          <span className="text-sm text-slate-700">Duração (min)</span>
          <CampoDuracao valor={duracao} aoMudar={(d) => mudou(() => setDuracao(d))} className={`${campo} mt-1`} />
        </label>
        <label className="block">
          <span className="text-sm text-slate-700">Profissional</span>
          <select value={prof} disabled={!podeTrocarProfissional} onChange={(e) => mudou(() => setProf(e.target.value))} className={`${campo} mt-1 disabled:bg-slate-100`}>
            {(profissionais.some((x) => x.id === prof) ? profissionais : [{ id: prof, nome: item.profissional }, ...profissionais]).map((x) => (
              <option key={x.id} value={x.id}>{x.nome}</option>
            ))}
          </select>
        </label>
      </div>

      {avisos && avisos.length > 0 && (
        <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <ul className="list-disc space-y-1 pl-5">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={ciente} onChange={(e) => setCiente(e.target.checked)} className="h-5 w-5 accent-blue-600" />
            Entendi, remarcar mesmo assim
          </label>
        </div>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={aoFechar} className="rounded-lg px-4 py-2.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-white">
          Fechar
        </button>
        <button
          type="button"
          disabled={enviando || (avisos !== null && avisos.length > 0 && !ciente)}
          onClick={() =>
            iniciar(async () => {
              setErro("");
              // 1º clique: confere a agenda; se houver aviso, pede confirmação.
              if (avisos === null) {
                const a = await avisosDaMarcacao(data, [{ servicoId: "", profissionalId: prof, inicio, duracao, ignorarItemId: item.id }]);
                setAvisos(a);
                if (a.length > 0) return;
              }
              const r = await remarcar(item.id, data, inicio, duracao, prof);
              if (!r.ok) return setErro(r.erro);
              aoSalvar(data);
            })
          }
          className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {enviando ? "Salvando..." : "Salvar novo horário"}
        </button>
      </div>
    </div>
  );
}
