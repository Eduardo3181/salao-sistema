"use client";

import { ArrowLeftRight, Banknote, CheckCircle2, CreditCard, HandCoins, NotebookPen, PiggyBank, QrCode, RotateCcw, Trash2, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Mensagem } from "@/components/ui";
import { FORMAS_QUE_DEIXAM_CREDITO, NOME_FORMA, type FormaPagamento } from "@/lib/comandas";
import { centavosParaTexto, formatarReais, reaisParaCentavos } from "@/lib/dinheiro";
import { calcularComissaoPendente, fecharComanda, lancarCaixinha, reabrirComanda, receberDeixandoCredito, receberPagamento, removerCaixinha, removerPagamento } from "../acoes";

const campo =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";
const botaoPrincipal = "rounded-lg bg-blue-600 px-4 py-3 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
const botaoSecundario = "rounded-lg px-4 py-2.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50";

const FORMAS: { valor: FormaPagamento; Icone: typeof Banknote }[] = [
  { valor: "dinheiro", Icone: Banknote },
  { valor: "pix", Icone: QrCode },
  { valor: "debito", Icone: CreditCard },
  { valor: "credito_vista", Icone: CreditCard },
  { valor: "credito_parcelado", Icone: CreditCard },
  { valor: "permuta", Icone: ArrowLeftRight },
  { valor: "divida", Icone: NotebookPen },
  { valor: "credito_cliente", Icone: PiggyBank },
];

/** Explicação curta das formas em que não entra dinheiro (decisões da dona, 08/12/2026). */
const EXPLICA: Partial<Record<FormaPagamento, string>> = {
  permuta:
    "Permuta: troca de serviço, sem entrar dinheiro. Não entra no caixa nem no \"Entrou\" dos relatórios e não gera comissão para o profissional.",
  divida:
    "Dívida: a cliente fica devendo. O valor vai para a ficha dela (aba Crédito / débito). Não entra no caixa agora; a comissão desta parte só vale quando a cliente pagar.",
  credito_cliente:
    "Crédito da cliente: usa o valor que ela deixou no salão. Desconta do saldo dela e não entra no caixa de hoje (o dinheiro entrou no dia em que ela deixou). A comissão conta normalmente.",
};

/** Dados para o campo "Lançar no dia" (calculados na página, no horário de Brasília). */
export type Lancamento = {
  sugerido: string; // dia do atendimento (dentro do limite)
  minimo: string; // hoje - 31
  hoje: string;
  caixasFechados: string[]; // dias (dentro do limite) cujo caixa já foi fechado
};

const diaBr = (d: string) => d.split("-").reverse().join("/");

/** "Lançar no dia": em que dia o valor conta no relatório, no caixa e nas comissões (decisão da dona, 04/12/2026). */
function CampoDia({ dia, setDia, lancamento }: { dia: string; setDia: (d: string) => void; lancamento: Lancamento }) {
  const fechado = lancamento.caixasFechados.includes(dia);
  return (
    <div className="space-y-1.5">
      <label className="block max-w-xs">
        <span className="text-sm text-slate-700">Lançar no dia</span>
        <input
          type="date"
          value={dia}
          min={lancamento.minimo}
          max={lancamento.hoje}
          onChange={(e) => e.target.value && setDia(e.target.value)}
          className={`${campo} mt-1`}
        />
      </label>
      {dia !== lancamento.hoje && (
        <p className="text-sm text-slate-600">Este valor vai contar no relatório, no caixa e nas comissões de {diaBr(dia)}.</p>
      )}
      {fechado && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          O caixa de {diaBr(dia)} já foi fechado. Este valor vai mudar a conferência daquele dia. Fica anotado no Registro de atividades.
        </p>
      )}
    </div>
  );
}

/** Receber um pagamento (pode ser parte do total; repete até completar). */
export function Receber({
  comandaId,
  falta,
  lancamento,
  temCliente,
  agenda,
  creditoCliente = 0,
}: {
  comandaId: string;
  falta: number;
  lancamento: Lancamento;
  temCliente: boolean;
  agenda: string; // para onde voltar quando a comanda fecha (pedido da dona, 11/12/2026)
  creditoCliente?: number; // crédito que a cliente tem no salão (17/12/2026)
}) {
  const router = useRouter();
  const [dia, setDia] = useState(lancamento.sugerido);
  const [forma, setForma] = useState<FormaPagamento | null>(null);
  const [valor, setValor] = useState(centavosParaTexto(falta));
  const [parcelas, setParcelas] = useState(2);
  const [entregue, setEntregue] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  // Fechado num botão só; ao tocar, aparecem as formas de pagamento (pedido da dona, 07/12/2026).
  const [aberto, setAberto] = useState(false);
  // Valor a mais vira crédito da cliente (pedido da dona, 17/12/2026).
  const [deixarCredito, setDeixarCredito] = useState(false);

  const valorC = reaisParaCentavos(valor);
  const entregueC = reaisParaCentavos(entregue);
  const troco = forma === "dinheiro" && valorC !== null && entregueC !== null && entregueC >= valorC ? entregueC - valorC : null;
  const podeDeixar = forma !== null && FORMAS_QUE_DEIXAM_CREDITO.includes(forma) && temCliente;
  // Quanto passa do total: no dinheiro, o troco (se pagou o que falta); nas outras formas, o valor acima do que falta.
  // Quanto passa do total (pedido da dona, 17/12/2026): o valor digitado acima do que falta, em qualquer forma
  // (inclusive dinheiro); ou, no dinheiro com o valor exato, o troco de "Cliente entregou".
  const acimaDoTotal = forma !== null && FORMAS_QUE_DEIXAM_CREDITO.includes(forma) && valorC !== null && valorC > falta ? valorC - falta : 0;
  const aMais = acimaDoTotal > 0 ? acimaDoTotal : forma === "dinheiro" && troco !== null && troco > 0 && valorC === falta ? troco : 0;
  const passouSemCredito = acimaDoTotal > 0 && !(podeDeixar && deixarCredito);
  const comCredito = aMais > 0 && podeDeixar && deixarCredito;

  return (
    <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold text-slate-900">Receber</h2>
        <span className="text-sm text-slate-600">Falta {formatarReais(falta)}</span>
      </div>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      {aviso && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200">{aviso}</p>}

      {!aberto ? (
        <button type="button" onClick={() => setAberto(true)} className={`flex w-full items-center justify-center gap-2 ${botaoPrincipal}`}>
          <Wallet aria-hidden className="h-5 w-5" /> Receber pagamento
        </button>
      ) : (
      <>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">Forma de pagamento</legend>
        {FORMAS.filter(({ valor: f }) => f !== "credito_cliente" || creditoCliente > 0).map(({ valor: f, Icone }) => (
          <button
            key={f}
            type="button"
            aria-pressed={forma === f}
            onClick={() => {
              setForma(f);
              setErro(null);
              setAviso(null);
              setDeixarCredito(false);
              setValor(centavosParaTexto(f === "credito_cliente" ? Math.min(falta, creditoCliente) : falta));
            }}
            className={`flex items-center gap-2 rounded-lg px-3 py-3 text-sm font-medium ring-1 ${
              forma === f ? "bg-blue-50 text-blue-800 ring-2 ring-blue-500" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"
            }`}
          >
            <Icone aria-hidden className="h-4 w-4" /> {NOME_FORMA[f]}
            {f === "credito_cliente" && <span className="ml-auto text-xs text-emerald-700">{formatarReais(creditoCliente)}</span>}
          </button>
        ))}
      </fieldset>

      {forma && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-sm text-slate-700">Valor a pagar (R$)</span>
              <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} className={`${campo} mt-1`} />
            </label>
            {forma === "credito_parcelado" && (
              <label className="block">
                <span className="text-sm text-slate-700">Parcelas</span>
                <select value={parcelas} onChange={(e) => setParcelas(Number(e.target.value))} className={`${campo} mt-1`}>
                  {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                    <option key={n} value={n}>{n}x</option>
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
          {EXPLICA[forma] && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 ring-1 ring-slate-200">{EXPLICA[forma]}</p>}
          {forma === "divida" && !temCliente && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              Esta comanda está sem cliente. Para deixar em dívida, a comanda precisa ter o nome da cliente.
            </p>
          )}
          {valorC !== null && valorC < falta && <p className="text-sm text-slate-600">Pagamento de parte do valor: depois receba o restante em outra forma.</p>}
          <CampoDia dia={dia} setDia={setDia} lancamento={lancamento} />
          {troco !== null && troco > 0 && !comCredito && <p className="text-base font-semibold text-emerald-800">Troco: {formatarReais(troco)}</p>}
          {aMais > 0 && podeDeixar && (
            <label className="flex items-start gap-3 rounded-lg bg-emerald-50 px-3 py-3 ring-1 ring-emerald-200">
              <input type="checkbox" checked={deixarCredito} onChange={(e) => setDeixarCredito(e.target.checked)} className="mt-0.5 h-5 w-5 accent-emerald-600" />
              <span className="text-sm text-emerald-900">
                <strong>
                  Deixar {formatarReais(aMais)} de crédito para a cliente
                </strong>
                <span className="block text-emerald-800">
                  {forma === "dinheiro" && acimaDoTotal === 0 ? "Em vez de devolver o troco. " : ""}O valor entra no caixa de hoje e fica na ficha dela para usar na próxima visita.
                </span>
              </span>
            </label>
          )}
          {acimaDoTotal > 0 && !temCliente && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              O valor é maior do que falta pagar. Para deixar crédito, a comanda precisa ter o nome da cliente.
            </p>
          )}
          {forma === "dinheiro" && troco !== null && troco > 0 && valorC !== falta && temCliente && (
            <p className="text-sm text-slate-600">Para deixar o troco de crédito, receba o valor total que falta ({formatarReais(falta)}).</p>
          )}

          <button
            type="button"
            disabled={enviando || (forma === "divida" && !temCliente) || passouSemCredito}
            onClick={() =>
              iniciar(async () => {
                setErro(null);
                const r = comCredito
                  ? await receberDeixandoCredito(comandaId, forma, falta, aMais, parcelas, dia)
                  : await receberPagamento(comandaId, forma, valor, parcelas, entregue, dia);
                if (!r.ok) return setErro(r.erro);
                // Comanda fechada: volta para a agenda (o troco aparece num aviso lá).
                if (r.dados.fechou) return router.push(voltarParaAgenda(agenda, r.dados.troco));
                setAviso(
                  r.dados.fechou
                    ? `Pagamento registrado. Comanda fechada.${r.dados.troco > 0 ? ` Troco: ${formatarReais(r.dados.troco)}.` : ""}`
                    : `Pagamento registrado.${r.dados.troco > 0 ? ` Troco: ${formatarReais(r.dados.troco)}.` : ""} Falta receber o restante.`,
                );
                setForma(null);
                setEntregue("");
                router.refresh();
              })
            }
            className={`w-full ${botaoPrincipal}`}
          >
            {enviando
              ? "Registrando..."
              : comCredito
                ? `Receber ${formatarReais(falta + aMais)} e deixar ${formatarReais(aMais)} de crédito`
                : forma === "credito_cliente"
                  ? `Usar ${valorC !== null ? formatarReais(valorC) : ""} do crédito`
              : forma === "divida"
                ? `Deixar ${valorC !== null ? formatarReais(valorC) : ""} em dívida`
                : forma === "permuta"
                  ? `Registrar ${valorC !== null ? formatarReais(valorC) : ""} em permuta`
                  : `Receber ${valorC !== null ? formatarReais(valorC) : ""} no ${NOME_FORMA[forma]}`}
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => {
          setAberto(false);
          setForma(null);
        }}
        className="text-sm font-medium text-slate-600 hover:underline"
      >
        Fechar as opções de pagamento
      </button>
      </>
      )}
    </section>
  );
}

/** Endereço da agenda com o aviso "Comanda fechada" (e o troco, se houver). */
function voltarParaAgenda(agenda: string, troco: number) {
  return `${agenda}${agenda.includes("?") ? "&" : "?"}fechou=1${troco > 0 ? `&troco=${troco}` : ""}`;
}

/** Comanda que já não deve nada (ex.: tudo com desconto): fechar sem receber. */
export function FecharSemValor({ comandaId, lancamento, agenda }: { comandaId: string; lancamento: Lancamento; agenda: string }) {
  const router = useRouter();
  const [dia, setDia] = useState(lancamento.sugerido);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  return (
    <div className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <CampoDia dia={dia} setDia={setDia} lancamento={lancamento} />
      <button
        type="button"
        disabled={enviando}
        onClick={() =>
          iniciar(async () => {
            const r = await fecharComanda(comandaId, dia);
            if (!r.ok) return setErro(r.erro);
            router.push(voltarParaAgenda(agenda, 0));
          })
        }
        className={`flex w-full items-center justify-center gap-2 ${botaoPrincipal}`}
      >
        <CheckCircle2 aria-hidden className="h-5 w-5" /> Fechar comanda
      </button>
    </div>
  );
}

/** Remover um pagamento lançado errado (recepção/dono, com motivo). */
export function RemoverPagamento({ comandaId, pagamentoId }: { comandaId: string; pagamentoId: string }) {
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
    <div className="mt-2 w-full space-y-2 rounded-lg bg-red-50 p-3 ring-1 ring-red-200">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <label className="block">
        <span className="text-xs text-red-900">Por que remover? (fica registrado)</span>
        <input value={motivo} maxLength={200} placeholder="Ex.: passou no cartão errado" onChange={(e) => setMotivo(e.target.value)} className={`${campo} mt-1`} />
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className={botaoSecundario}>Voltar</button>
        <button
          type="button"
          disabled={enviando || motivo.trim().length < 3}
          onClick={() =>
            iniciar(async () => {
              const r = await removerPagamento(comandaId, pagamentoId, motivo);
              if (!r.ok) return setErro(r.erro);
              router.refresh();
            })
          }
          className="rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          Remover pagamento
        </button>
      </div>
    </div>
  );
}

/** Reabrir comanda fechada (recepção/dono, com motivo). */
export function ReabrirComanda({ comandaId }: { comandaId: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();

  if (!aberto)
    return (
      <button type="button" onClick={() => setAberto(true)} className="flex items-center gap-1.5 text-sm font-semibold text-blue-600 hover:underline">
        <RotateCcw aria-hidden className="h-4 w-4" /> Reabrir comanda
      </button>
    );
  return (
    <div className="space-y-3 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200">
      <p className="font-semibold text-amber-900">Reabrir esta comanda?</p>
      <p className="text-sm text-amber-900">Os pagamentos já recebidos continuam. As comissões desta comanda são desfeitas e calculadas de novo quando ela fechar. Depois de ajustar, receba a diferença (se houver).</p>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <label className="block">
        <span className="text-sm text-amber-900">Motivo (fica registrado)</span>
        <input value={motivo} maxLength={200} placeholder="Ex.: faltou lançar um produto" onChange={(e) => setMotivo(e.target.value)} className={`${campo} mt-1`} />
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className={botaoSecundario}>Voltar</button>
        <button
          type="button"
          disabled={enviando || motivo.trim().length < 3}
          onClick={() =>
            iniciar(async () => {
              const r = await reabrirComanda(comandaId, motivo);
              if (!r.ok) return setErro(r.erro);
              setAberto(false);
              router.refresh();
            })
          }
          className="rounded-lg bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          {enviando ? "Reabrindo..." : "Reabrir comanda"}
        </button>
      </div>
    </div>
  );
}

/** Comissão que não foi calculada no fechamento (ex.: regra de assistente faltando). */
export function CalcularComissao({ comandaId }: { comandaId: string }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  return (
    <div className="space-y-3 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200">
      <p className="text-sm text-amber-900">A comissão desta comanda ainda não foi calculada.</p>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <button
        type="button"
        disabled={enviando}
        onClick={() =>
          iniciar(async () => {
            setErro(null);
            const r = await calcularComissaoPendente(comandaId);
            if (!r.ok) return setErro(r.erro);
            router.refresh();
          })
        }
        className="rounded-lg bg-amber-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
      >
        {enviando ? "Calculando..." : "Calcular comissão agora"}
      </button>
    </div>
  );
}

/** Pessoa que pode receber caixinha; "daComanda" = atendeu nesta comanda (aparece primeiro). */
export type PessoaCaixinha = { id: string; nome: string; assistente: boolean; daComanda: boolean };
/** Caixinha já lançada nesta comanda (para a lista). */
export type CaixinhaLancada = { id: string; nome: string; valor: number; repasse: number | null; removida: string | null };

/**
 * Caixinha (decisões da dona, 07/12/2026): lançada antes de receber, só "para quem" e "quanto".
 * Entra no total da comanda; a cliente paga tudo junto em "Receber pagamento".
 * A regra (taxa do cartão e repasse) vem das Configurações > Comissões e vale quando a comanda fecha.
 */
export function Caixinha({
  comandaId,
  pessoas,
  caixinhas,
  podeLancar,
  podeRemover,
  regra,
}: {
  comandaId: string;
  pessoas: PessoaCaixinha[];
  caixinhas: CaixinhaLancada[];
  podeLancar: boolean;
  podeRemover: boolean;
  regra: string;
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [pessoa, setPessoa] = useState("");
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, iniciar] = useTransition();
  const valorC = reaisParaCentavos(valor);
  const daComanda = pessoas.filter((x) => x.daComanda);
  const outras = pessoas.filter((x) => !x.daComanda);
  const rotulo = (x: PessoaCaixinha) => `${x.nome}${x.assistente ? " (assistente)" : ""}`;

  if (!podeLancar && caixinhas.length === 0) return null;
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <HandCoins aria-hidden className="h-5 w-5 text-emerald-600" /> Caixinha
        </h2>
        <span className="text-xs text-slate-500">Entra no total da comanda</span>
      </div>
      {aviso && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 ring-1 ring-emerald-200">{aviso}</p>}

      {caixinhas.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
          {caixinhas.map((c) => (
            <li key={c.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
              <span className={c.removida ? "text-slate-400" : "text-slate-800"}>
                <span className={c.removida ? "line-through" : ""}>
                  {c.nome}
                </span>
                {!c.removida && c.repasse !== null && c.repasse !== c.valor && (
                  <span className="block text-xs text-slate-500">Recebe {formatarReais(c.repasse)} (desconta a parte da taxa do cartão)</span>
                )}
                {c.removida && <span className="block text-xs">Removida: {c.removida}</span>}
              </span>
              <span className={`font-medium ${c.removida ? "text-slate-400 line-through" : "text-slate-800"}`}>{formatarReais(c.valor)}</span>
              {podeRemover && !c.removida && <RemoverCaixinha comandaId={comandaId} caixinhaId={c.id} />}
            </li>
          ))}
        </ul>
      )}

      {podeLancar &&
        (!aberto ? (
          <button
            type="button"
            onClick={() => {
              setAberto(true);
              setAviso(null);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-300 hover:bg-emerald-50"
          >
            <HandCoins aria-hidden className="h-4 w-4" /> Lançar caixinha
          </button>
        ) : (
          <div className="space-y-3">
            {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
            <label className="block">
              <span className="text-sm text-slate-700">Para quem</span>
              <select value={pessoa} onChange={(e) => setPessoa(e.target.value)} className={`${campo} mt-1`}>
                <option value="">Escolha...</option>
                {daComanda.length > 0 && (
                  <optgroup label="Atendeu nesta comanda">
                    {daComanda.map((x) => (
                      <option key={x.id} value={x.id}>{rotulo(x)}</option>
                    ))}
                  </optgroup>
                )}
                {outras.length > 0 && (
                  <optgroup label="Outras pessoas da equipe">
                    {outras.map((x) => (
                      <option key={x.id} value={x.id}>{rotulo(x)}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <label className="block">
              <span className="text-sm text-slate-700">Valor da caixinha (R$)</span>
              <input inputMode="decimal" value={valor} placeholder="Ex.: 10" onChange={(e) => setValor(e.target.value)} className={`${campo} mt-1`} />
            </label>
            <p className="text-xs text-slate-500">{regra}</p>
            <div className="flex flex-wrap gap-2">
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
                disabled={enviando || !pessoa || valorC === null || valorC < 1}
                onClick={() =>
                  iniciar(async () => {
                    setErro(null);
                    const r = await lancarCaixinha(comandaId, pessoa, valor);
                    if (!r.ok) return setErro(r.erro);
                    const nome = pessoas.find((x) => x.id === pessoa)?.nome ?? "";
                    setAviso(`Caixinha de ${formatarReais(valorC ?? 0)} lançada para ${nome}. Ela já está somada no total a receber.`);
                    setAberto(false);
                    setPessoa("");
                    setValor("");
                    router.refresh();
                  })
                }
                className="flex-1 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {enviando ? "Lançando..." : `Lançar caixinha${valorC ? ` de ${formatarReais(valorC)}` : ""}`}
              </button>
            </div>
          </div>
        ))}
    </section>
  );
}

/** Remover caixinha lançada errado (recepção/dono, com motivo). */
function RemoverCaixinha({ comandaId, caixinhaId }: { comandaId: string; caixinhaId: string }) {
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
    <div className="mt-2 w-full space-y-2 rounded-lg bg-red-50 p-3 ring-1 ring-red-200">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <label className="block">
        <span className="text-xs text-red-900">Por que remover? (fica registrado)</span>
        <input value={motivo} maxLength={200} placeholder="Ex.: lançada para a pessoa errada" onChange={(e) => setMotivo(e.target.value)} className={`${campo} mt-1`} />
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className={botaoSecundario}>Voltar</button>
        <button
          type="button"
          disabled={enviando || motivo.trim().length < 3}
          onClick={() =>
            iniciar(async () => {
              const r = await removerCaixinha(comandaId, caixinhaId, motivo);
              if (!r.ok) return setErro(r.erro);
              router.refresh();
            })
          }
          className="rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          Remover caixinha
        </button>
      </div>
    </div>
  );
}
