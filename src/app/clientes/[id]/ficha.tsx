"use client";

/**
 * Ficha da cliente (pedido da dona, 08/12/2026): anotações da equipe e crédito/débito.
 * As regras de quem pode o quê ficam no banco; aqui só mostramos os botões certos.
 */
import { Banknote, BellRing, Check, CreditCard, HandCoins, NotebookPen, Pencil, QrCode, Trash2, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import { Mensagem } from "@/components/ui";
import { NOME_FORMA, type FormaPagamento } from "@/lib/comandas";
import { centavosParaTexto, formatarReais, reaisParaCentavos } from "@/lib/dinheiro";
import { dataBrasil, PRAZOS, somarPrazo } from "@/lib/lembretes";
import {
  anotarCliente,
  apagarAnotacao,
  apagarLembrete,
  criarLembrete,
  desfazerRecebimentoDivida,
  editarAnotacao,
  lancarSaldoCliente,
  marcarLembreteAvisado,
  receberDividaCliente,
  removerSaldoCliente,
} from "../acoes";

const campo =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";
const botaoPrincipal = "rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
const botaoSecundario = "rounded-lg px-4 py-2.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50";
const botaoLink = "flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline";
const cartao = "rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200";

// ---------------------------------------------------------------------------
// Anotações
// ---------------------------------------------------------------------------
export type Anotacao = { id: string; texto: string; autor: string; quando: string; editada: boolean; podeMexer: boolean };

export function Anotacoes({ clienteId, anotacoes, podeEscrever }: { clienteId: string; anotacoes: Anotacao[]; podeEscrever: boolean }) {
  const router = useRouter();
  const [nova, setNova] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();

  return (
    <section className={`${cartao} space-y-4`}>
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <NotebookPen aria-hidden className="h-5 w-5 text-blue-600" /> Anotações
        </h2>
        <p className="text-sm text-slate-500">Cor, fórmula, procedimentos, preferências e cuidados. Só o gestor e os profissionais veem. Não coloque CPF, endereço ou dados de saúde além do essencial.</p>
      </div>

      {podeEscrever && (
        <div className="space-y-2">
          {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
          <textarea
            value={nova}
            maxLength={2000}
            rows={3}
            placeholder="Ex.: Coloração 7.1 + OX 20 volumes, pausa de 35 minutos."
            onChange={(e) => setNova(e.target.value)}
            className={campo}
          />
          <button
            type="button"
            disabled={enviando || !nova.trim()}
            onClick={() =>
              iniciar(async () => {
                setErro(null);
                const r = await anotarCliente(clienteId, nova);
                if (!r.ok) return setErro(r.erro);
                setNova("");
                router.refresh();
              })
            }
            className={botaoPrincipal}
          >
            {enviando ? "Salvando..." : "Salvar anotação"}
          </button>
        </div>
      )}

      {anotacoes.length === 0 ? (
        <p className="text-sm text-slate-500">Nenhuma anotação ainda.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {anotacoes.map((a) => (
            <ItemAnotacao key={a.id} clienteId={clienteId} anotacao={a} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ItemAnotacao({ clienteId, anotacao: a }: { clienteId: string; anotacao: Anotacao }) {
  const router = useRouter();
  const [modo, setModo] = useState<null | "editar" | "apagar">(null);
  const [texto, setTexto] = useState(a.texto);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  const executar = (f: () => Promise<{ ok: true } | { ok: false; erro: string }>) =>
    iniciar(async () => {
      setErro(null);
      const r = await f();
      if (!r.ok) return setErro(r.erro);
      setModo(null);
      router.refresh();
    });

  return (
    <li className="space-y-2 py-3">
      <p className="text-xs text-slate-500">
        {a.quando} · {a.autor}
        {a.editada && " · editada"}
      </p>
      {modo === "editar" ? (
        <textarea value={texto} maxLength={2000} rows={3} onChange={(e) => setTexto(e.target.value)} className={campo} />
      ) : (
        <p className="whitespace-pre-wrap text-sm text-slate-900">{a.texto}</p>
      )}
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      {a.podeMexer &&
        (modo === null ? (
          <div className="flex gap-4">
            <button type="button" onClick={() => setModo("editar")} className={botaoLink}>
              <Pencil aria-hidden className="h-3.5 w-3.5" /> Editar
            </button>
            <button type="button" onClick={() => setModo("apagar")} className="flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline">
              <Trash2 aria-hidden className="h-3.5 w-3.5" /> Apagar
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {modo === "apagar" && <span className="text-sm text-red-900">Apagar esta anotação? Não tem volta.</span>}
            <button
              type="button"
              onClick={() => {
                setModo(null);
                setTexto(a.texto);
                setErro(null);
              }}
              className={botaoSecundario}
            >
              Voltar
            </button>
            <button
              type="button"
              disabled={enviando || (modo === "editar" && !texto.trim())}
              onClick={() => executar(() => (modo === "editar" ? editarAnotacao(clienteId, a.id, texto) : apagarAnotacao(clienteId, a.id)))}
              className={
                modo === "apagar"
                  ? "rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                  : botaoPrincipal
              }
            >
              {enviando ? "Salvando..." : modo === "apagar" ? "Apagar" : "Salvar"}
            </button>
          </div>
        ))}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Crédito e débito
// ---------------------------------------------------------------------------
export type LinhaSaldo =
  | { id: string; origem: "lancamento"; tipo: "credito" | "debito"; valor: number; descricao: string; data: string; removido: string | null; automatico?: boolean }
  | { id: string; origem: "comanda" | "divida"; tipo: "debito"; valor: number; descricao: string; data: string; href: string };

/** Pagamento de dívida já recebido (entrou no caixa do dia). */
export type RecebimentoDivida = { id: string; data: string; forma: FormaPagamento; parcelas: number; valor: number; removido: string | null };

export function CreditoDebito({
  clienteId,
  linhas,
  podeLancar,
  recebimentos = [],
}: {
  clienteId: string;
  linhas: LinhaSaldo[];
  podeLancar: boolean;
  recebimentos?: RecebimentoDivida[];
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [tipo, setTipo] = useState<"credito" | "debito">("credito");
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  const valorC = reaisParaCentavos(valor);

  const ativas = linhas.filter((l) => l.origem !== "lancamento" || !l.removido);
  const saldo = ativas.reduce((s, l) => s + (l.tipo === "credito" ? l.valor : -l.valor), 0);
  const totalDividas = linhas.filter((l) => l.origem === "divida").reduce((s, l) => s + l.valor, 0);

  return (
    <section className={`${cartao} space-y-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold text-slate-900">
            <Wallet aria-hidden className="h-5 w-5 text-blue-600" /> Crédito / débito
          </h2>
          <p className="text-sm text-slate-500">
            Dívidas de comanda entram no caixa quando a cliente pagar (botão Receber). Os lançamentos feitos à mão são só para controle.
          </p>
        </div>
        <div
          className={`rounded-xl px-4 py-2 text-right ring-1 ${
            saldo > 0 ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : saldo < 0 ? "bg-red-50 text-red-900 ring-red-200" : "bg-slate-50 text-slate-700 ring-slate-200"
          }`}
        >
          <p className="text-xs font-medium">{saldo > 0 ? "Crédito da cliente" : saldo < 0 ? "Em aberto (a cliente deve)" : "Sem pendências"}</p>
          <p className="text-lg font-semibold">{formatarReais(Math.abs(saldo))}</p>
        </div>
      </div>

      {linhas.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
          {linhas.map((l) => (
            <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <span className={l.origem === "lancamento" && l.removido ? "text-slate-400" : "text-slate-800"}>
                <span className={l.origem === "lancamento" && l.removido ? "line-through" : ""}>
                  {l.origem !== "lancamento" ? (
                    <a href={l.href} className="font-medium text-blue-700 hover:underline">
                      {l.descricao}
                    </a>
                  ) : (
                    l.descricao
                  )}
                </span>
                <span className="block text-xs text-slate-500">
                  {l.data} · {l.origem === "divida" ? "dívida" : l.tipo === "credito" ? "crédito" : "débito"}
                  {l.origem === "lancamento" && l.removido && ` · removido: ${l.removido}`}
                </span>
              </span>
              <span
                className={`font-medium ${
                  l.origem === "lancamento" && l.removido ? "text-slate-400 line-through" : l.tipo === "credito" ? "text-emerald-700" : "text-red-700"
                }`}
              >
                {l.tipo === "credito" ? "+ " : "− "}
                {formatarReais(l.valor)}
              </span>
              {podeLancar && l.origem === "lancamento" && !l.removido && !l.automatico && <RemoverLancamento clienteId={clienteId} id={l.id} />}
            </li>
          ))}
        </ul>
      )}

      {podeLancar && totalDividas > 0 && <ReceberDivida clienteId={clienteId} total={totalDividas} />}

      {recebimentos.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-700">Dívidas pagas</h3>
          <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {recebimentos.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <span className={r.removido ? "text-slate-400" : "text-slate-800"}>
                  <span className={r.removido ? "line-through" : ""}>
                    Pagou {r.forma === "credito_parcelado" ? `no ${NOME_FORMA[r.forma]} em ${r.parcelas}x` : `no ${NOME_FORMA[r.forma]}`}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {r.data} · entrou no caixa desse dia{r.removido && ` · desfeito: ${r.removido}`}
                  </span>
                </span>
                <span className={`font-medium ${r.removido ? "text-slate-400 line-through" : "text-emerald-700"}`}>{formatarReais(r.valor)}</span>
                {podeLancar && !r.removido && <DesfazerRecebimento clienteId={clienteId} id={r.id} />}
              </li>
            ))}
          </ul>
        </div>
      )}

      {podeLancar &&
        (!aberto ? (
          <button type="button" onClick={() => setAberto(true)} className={botaoSecundario}>
            Lançar crédito ou débito
          </button>
        ) : (
          <div className="space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
            {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
            <fieldset className="flex gap-2">
              <legend className="sr-only">Tipo</legend>
              {(
                [
                  ["credito", "Crédito", "a cliente deixou dinheiro com o salão"],
                  ["debito", "Débito", "a cliente ficou devendo"],
                ] as const
              ).map(([v, rotulo, dica]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={tipo === v}
                  onClick={() => setTipo(v)}
                  className={`flex-1 rounded-lg px-3 py-2 text-left text-sm ring-1 ${
                    tipo === v ? "bg-white font-semibold text-blue-800 ring-2 ring-blue-500" : "bg-white text-slate-700 ring-slate-300"
                  }`}
                >
                  {rotulo}
                  <span className="block text-xs font-normal text-slate-500">{dica}</span>
                </button>
              ))}
            </fieldset>
            <label className="block">
              <span className="text-sm text-slate-700">Valor (R$)</span>
              <input inputMode="decimal" value={valor} placeholder="Ex.: 50" onChange={(e) => setValor(e.target.value)} className={`${campo} mt-1`} />
            </label>
            <label className="block">
              <span className="text-sm text-slate-700">De onde vem o valor</span>
              <input
                value={descricao}
                maxLength={200}
                placeholder={tipo === "credito" ? "Ex.: pagou adiantado a escova do dia 20" : "Ex.: ficou devendo a hidratação de 05/12"}
                onChange={(e) => setDescricao(e.target.value)}
                className={`${campo} mt-1`}
              />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setAberto(false);
                  setErro(null);
                }}
                className={botaoSecundario}
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={enviando || valorC === null || valorC < 1 || descricao.trim().length < 3}
                onClick={() =>
                  iniciar(async () => {
                    setErro(null);
                    const r = await lancarSaldoCliente(clienteId, tipo, valor, descricao);
                    if (!r.ok) return setErro(r.erro);
                    setAberto(false);
                    setValor("");
                    setDescricao("");
                    router.refresh();
                  })
                }
                className={`flex-1 ${botaoPrincipal}`}
              >
                {enviando ? "Lançando..." : `Lançar ${tipo === "credito" ? "crédito" : "débito"}${valorC ? ` de ${formatarReais(valorC)}` : ""}`}
              </button>
            </div>
          </div>
        ))}
    </section>
  );
}

const FORMAS_RECEBER: { valor: FormaPagamento; Icone: typeof Banknote }[] = [
  { valor: "dinheiro", Icone: Banknote },
  { valor: "pix", Icone: QrCode },
  { valor: "debito", Icone: CreditCard },
  { valor: "credito_vista", Icone: CreditCard },
  { valor: "credito_parcelado", Icone: CreditCard },
];

/** A cliente veio pagar a dívida: entra no caixa de hoje e libera a comissão dessa parte (decisão da dona, 08/12/2026). */
function ReceberDivida({ clienteId, total }: { clienteId: string; total: number }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [forma, setForma] = useState<FormaPagamento | null>(null);
  const [valor, setValor] = useState(centavosParaTexto(total));
  const [parcelas, setParcelas] = useState(2);
  const [entregue, setEntregue] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  const valorC = reaisParaCentavos(valor);
  const entregueC = reaisParaCentavos(entregue);
  const troco = forma === "dinheiro" && valorC !== null && entregueC !== null && entregueC >= valorC ? entregueC - valorC : null;

  if (!aberto)
    return (
      <div className="space-y-2">
        {aviso && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200">{aviso}</p>}
        <button type="button" onClick={() => setAberto(true)} className={`flex w-full items-center justify-center gap-2 ${botaoPrincipal}`}>
          <HandCoins aria-hidden className="h-5 w-5" /> Receber pagamento da dívida
        </button>
      </div>
    );

  return (
    <div className="space-y-3 rounded-xl bg-blue-50/50 p-4 ring-1 ring-blue-200">
      <p className="text-sm text-slate-700">
        A cliente deve {formatarReais(total)}. O valor recebido entra no caixa de hoje e abate primeiro a dívida mais antiga.
      </p>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">Como a cliente está pagando</legend>
        {FORMAS_RECEBER.map(({ valor: f, Icone }) => (
          <button
            key={f}
            type="button"
            aria-pressed={forma === f}
            onClick={() => {
              setForma(f);
              setErro(null);
            }}
            className={`flex items-center gap-2 rounded-lg px-3 py-3 text-sm font-medium ring-1 ${
              forma === f ? "bg-blue-50 text-blue-800 ring-2 ring-blue-500" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"
            }`}
          >
            <Icone aria-hidden className="h-4 w-4" /> {NOME_FORMA[f]}
          </button>
        ))}
      </fieldset>
      {forma && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-sm text-slate-700">Valor (R$)</span>
            <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} className={`${campo} mt-1`} />
          </label>
          {forma === "credito_parcelado" && (
            <label className="block">
              <span className="text-sm text-slate-700">Parcelas</span>
              <select value={parcelas} onChange={(e) => setParcelas(Number(e.target.value))} className={`${campo} mt-1`}>
                {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                  <option key={n} value={n}>
                    {n}x
                  </option>
                ))}
              </select>
            </label>
          )}
          {forma === "dinheiro" && (
            <label className="block">
              <span className="text-sm text-slate-700">Cliente entregou (R$)</span>
              <input inputMode="decimal" value={entregue} placeholder="opcional" onChange={(e) => setEntregue(e.target.value)} className={`${campo} mt-1`} />
            </label>
          )}
        </div>
      )}
      {valorC !== null && valorC > 0 && valorC < total && <p className="text-sm text-slate-600">Pagamento de parte da dívida: o restante continua em aberto.</p>}
      {troco !== null && troco > 0 && <p className="text-base font-semibold text-emerald-800">Troco: {formatarReais(troco)}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setAberto(false);
            setForma(null);
            setErro(null);
          }}
          className={botaoSecundario}
        >
          Voltar
        </button>
        <button
          type="button"
          disabled={enviando || !forma || valorC === null || valorC < 1}
          onClick={() =>
            forma &&
            iniciar(async () => {
              setErro(null);
              const r = await receberDividaCliente(clienteId, forma, valor, parcelas, entregue);
              if (!r.ok) return setErro(r.erro);
              setAviso(
                `Pagamento de ${formatarReais(valorC ?? 0)} registrado. Entrou no caixa de hoje.${r.dados.troco > 0 ? ` Troco: ${formatarReais(r.dados.troco)}.` : ""}${
                  r.dados.falta > 0 ? ` Ainda falta ${formatarReais(r.dados.falta)}.` : " Dívida quitada."
                }`,
              );
              setAberto(false);
              setForma(null);
              setEntregue("");
              router.refresh();
            })
          }
          className={`flex-1 ${botaoPrincipal}`}
        >
          {enviando ? "Registrando..." : `Receber${valorC ? ` ${formatarReais(valorC)}` : ""}${forma ? ` no ${NOME_FORMA[forma]}` : ""}`}
        </button>
      </div>
    </div>
  );
}

function DesfazerRecebimento({ clienteId, id }: { clienteId: string; id: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  if (!aberto)
    return (
      <button type="button" onClick={() => setAberto(true)} className="flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline">
        <Trash2 aria-hidden className="h-3.5 w-3.5" /> Desfazer
      </button>
    );
  return (
    <div className="w-full space-y-2 pt-1">
      <p className="text-sm text-red-900">A dívida volta a ficar em aberto, o valor sai do caixa daquele dia e a comissão liberada é desfeita.</p>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <input value={motivo} maxLength={200} placeholder="Motivo (ex.: lançado em dobro)" onChange={(e) => setMotivo(e.target.value)} className={campo} />
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className={botaoSecundario}>
          Voltar
        </button>
        <button
          type="button"
          disabled={enviando || motivo.trim().length < 3}
          onClick={() =>
            iniciar(async () => {
              setErro(null);
              const r = await desfazerRecebimentoDivida(clienteId, id, motivo);
              if (!r.ok) return setErro(r.erro);
              setAberto(false);
              router.refresh();
            })
          }
          className="flex-1 rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          {enviando ? "Desfazendo..." : "Desfazer recebimento"}
        </button>
      </div>
    </div>
  );
}

function RemoverLancamento({ clienteId, id }: { clienteId: string; id: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  if (!aberto)
    return (
      <button type="button" onClick={() => setAberto(true)} className="flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline">
        <Trash2 aria-hidden className="h-3.5 w-3.5" /> Remover
      </button>
    );
  return (
    <div className="w-full space-y-2 pt-1">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <input value={motivo} maxLength={200} placeholder="Motivo (ex.: lançado em dobro)" onChange={(e) => setMotivo(e.target.value)} className={campo} />
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className={botaoSecundario}>
          Voltar
        </button>
        <button
          type="button"
          disabled={enviando || motivo.trim().length < 3}
          onClick={() =>
            iniciar(async () => {
              setErro(null);
              const r = await removerSaldoCliente(clienteId, id, motivo);
              if (!r.ok) return setErro(r.erro);
              router.refresh();
            })
          }
          className="rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          {enviando ? "Removendo..." : "Remover lançamento"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Abas da ficha
// ---------------------------------------------------------------------------
export function Abas({ abas }: { abas: { id: string; titulo: string; aviso?: number; conteudo: ReactNode }[] }) {
  const [atual, setAtual] = useState(abas[0]?.id);
  const ativa = abas.find((a) => a.id === atual) ?? abas[0];
  if (!ativa) return null;
  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Partes da ficha" className="flex gap-1 overflow-x-auto rounded-xl bg-slate-200/70 p-1">
        {abas.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={a.id === ativa.id}
            onClick={() => setAtual(a.id)}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold ${
              a.id === ativa.id ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:bg-white/60"
            }`}
          >
            {a.titulo}
            {a.aviso ? <span className="rounded-full bg-amber-500 px-1.5 text-xs font-bold text-white">{a.aviso}</span> : null}
          </button>
        ))}
      </div>
      <div role="tabpanel">{ativa.conteudo}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lembretes de retorno
// ---------------------------------------------------------------------------
export type Lembrete = { id: string; data: string; nota: string | null; autor: string; avisado: string | null; podeMarcar: boolean; podeApagar: boolean };

export function Lembretes({ clienteId, hoje, lembretes, podeCriar }: { clienteId: string; hoje: string; lembretes: Lembrete[]; podeCriar: boolean }) {
  const router = useRouter();
  const [escolha, setEscolha] = useState<string | null>(null); // índice do atalho ou "outra"
  const [outraData, setOutraData] = useState("");
  const [nota, setNota] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();

  const data = escolha === null ? "" : escolha === "outra" ? outraData : somarPrazo(hoje, PRAZOS[Number(escolha)]);
  const pendentes = lembretes.filter((l) => !l.avisado);
  const avisados = lembretes.filter((l) => l.avisado);
  const chip = (ativo: boolean) =>
    `rounded-lg px-3 py-2 text-sm font-medium ring-1 ${ativo ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"}`;

  function agir(f: () => Promise<{ ok: true } | { ok: false; erro: string }>) {
    iniciar(async () => {
      setErro(null);
      const r = await f();
      if (!r.ok) return setErro(r.erro);
      router.refresh();
    });
  }

  return (
    <section className={`${cartao} space-y-4`}>
      <div>
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <BellRing aria-hidden className="h-5 w-5 text-blue-600" /> Lembretes de retorno
        </h2>
        <p className="text-sm text-slate-500">
          No dia escolhido, o lembrete aparece na tela Início para quem criou, para o gestor e para a recepção, até alguém marcar &ldquo;Já avisei&rdquo;.
        </p>
      </div>

      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}

      {podeCriar && (
        <div className="space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
          <p className="text-sm font-medium text-slate-800">Avisar daqui a:</p>
          <div className="flex flex-wrap gap-2">
            {PRAZOS.map((p, i) => (
              <button key={p.rotulo} type="button" onClick={() => setEscolha(String(i))} className={chip(escolha === String(i))}>
                {p.rotulo}
              </button>
            ))}
            <button type="button" onClick={() => setEscolha("outra")} className={chip(escolha === "outra")}>
              Data personalizada
            </button>
          </div>
          {escolha === "outra" && (
            <label className="block max-w-xs">
              <span className="text-sm text-slate-700">Data</span>
              <input type="date" min={hoje} value={outraData} onChange={(e) => setOutraData(e.target.value)} className={`${campo} mt-1`} />
            </label>
          )}
          <label className="block">
            <span className="text-sm text-slate-700">O que lembrar (opcional)</span>
            <input
              value={nota}
              maxLength={200}
              placeholder="Ex.: retoque de raiz"
              onChange={(e) => setNota(e.target.value)}
              className={`${campo} mt-1`}
            />
          </label>
          {data && <p className="text-sm text-slate-700">Aviso em <strong>{dataBrasil(data)}</strong>.</p>}
          <button
            type="button"
            disabled={enviando || !data}
            onClick={() =>
              agir(async () => {
                const r = await criarLembrete(clienteId, data, nota);
                if (r.ok) {
                  setEscolha(null);
                  setOutraData("");
                  setNota("");
                }
                return r;
              })
            }
            className={botaoPrincipal}
          >
            {enviando ? "Salvando..." : "Criar lembrete"}
          </button>
        </div>
      )}

      {lembretes.length === 0 ? (
        <p className="text-sm text-slate-500">Nenhum lembrete.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {[...pendentes, ...avisados].map((l) => (
            <li key={l.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className={`text-sm font-semibold ${l.avisado ? "text-slate-400" : "text-slate-900"}`}>
                  {dataBrasil(l.data)}
                  {!l.avisado && l.data < hoje && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">Atrasado</span>}
                  {!l.avisado && l.data === hoje && <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-xs font-semibold text-blue-900">Hoje</span>}
                </p>
                {l.nota && <p className={`text-sm ${l.avisado ? "text-slate-400" : "text-slate-700"}`}>{l.nota}</p>}
                <p className="text-xs text-slate-500">
                  Criado por {l.autor}
                  {l.avisado && ` · avisado em ${l.avisado}`}
                </p>
              </div>
              <div className="flex shrink-0 gap-3">
                {!l.avisado && l.podeMarcar && (
                  <button type="button" disabled={enviando} onClick={() => agir(() => marcarLembreteAvisado(l.id, clienteId))} className={botaoLink}>
                    <Check aria-hidden className="h-3.5 w-3.5" /> Já avisei
                  </button>
                )}
                {l.podeApagar && (
                  <button
                    type="button"
                    disabled={enviando}
                    onClick={() => confirm("Apagar este lembrete?") && agir(() => apagarLembrete(clienteId, l.id))}
                    className="flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline"
                  >
                    <Trash2 aria-hidden className="h-3.5 w-3.5" /> Apagar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
