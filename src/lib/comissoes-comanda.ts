/**
 * Monta as comissões de uma comanda fechada (módulo puro: sem tela e sem banco).
 * Usa o motor (src/lib/comissoes.ts) item por item e devolve o que deve ser gravado.
 */
import {
  calcularComissaoItem,
  ratearProporcional,
  ratearTaxaEntreItens,
  resolverPercentual,
  type RegraAssistente,
  type ResultadoItem,
} from "@/lib/comissoes";
import { montarRegraAssistente, montarRegras, type LinhaConfigComissao, type LinhaRegraComissao } from "@/lib/comissoes-config";

export type ItemParaCalculo = {
  id: string;
  tipo: "servico" | "produto";
  servicoId: string | null;
  profissionalId: string | null; // no produto: quem vendeu (pode faltar)
  totalCentavos: number; // valor cobrado no item (já com o desconto do item)
  assistentes: string[];
};

export type EntradaComanda = {
  itens: ItemParaCalculo[];
  taxaTotalCentavos: number; // soma das taxas de cartão dos pagamentos ativos
  config: LinhaConfigComissao;
  regras: LinhaRegraComissao[];
  /**
   * Permuta e dívida (decisão da dona, 08/12/2026): a parte da comanda paga em permuta não gera comissão;
   * a parte em dívida só gera quando a cliente pagar (ver calcularLiberacaoDivida).
   * Dividem-se entre os itens na proporção do total da comanda (itens − desconto + caixinhas).
   */
  permutaCentavos?: number;
  dividaCentavos?: number;
  totalComandaCentavos?: number;
};

export type Snapshot = {
  v: 1;
  percentual: number;
  origem: "profissional_servico" | "servico" | "profissional" | "padrao_salao" | "produto" | "sem_comissao";
  descontarTaxa: boolean;
  valorCentavos: number;
  taxaCentavos: number;
  regraAssistente: ReturnType<typeof montarRegraAssistente>;
  resultado: ResultadoItem;
  /** Só quando houve permuta ou dívida na comanda: parte do item que ficou fora da base. */
  permutaCentavos?: number;
  dividaCentavos?: number;
  /** Assistentes do item (para liberar a comissão da dívida depois). */
  assistentesIds?: string[];
};

export type Lancamento = { item_id: string; profissional_id: string; papel: "profissional" | "assistente"; valor_centavos: number };

export type CalculoComanda = {
  itens: { item_id: string; snapshot: Snapshot }[];
  assistentes: { item_id: string; assistente_id: string; valor_centavos: number }[];
  lancamentos: Lancamento[];
};

export function calcularComanda(e: EntradaComanda): CalculoComanda {
  const regras = montarRegras(e.config, e.regras);
  const regraAssistente = montarRegraAssistente(e.config);
  const valores = e.itens.map((i) => i.totalCentavos);
  const taxas = ratearTaxaEntreItens(e.taxaTotalCentavos, valores);
  const { permuta, divida } = separarSemComissao(valores, e.permutaCentavos ?? 0, e.dividaCentavos ?? 0, e.totalComandaCentavos ?? 0);

  const saida: CalculoComanda = { itens: [], assistentes: [], lancamentos: [] };
  e.itens.forEach((item, n) => {
    let percentual = 0;
    let origem: Snapshot["origem"] = "sem_comissao";
    let assistentes: string[] = [];
    if (item.tipo === "servico" && item.profissionalId && item.servicoId) {
      const r = resolverPercentual(regras, item.profissionalId, item.servicoId);
      percentual = r.percentual;
      origem = r.origem;
      assistentes = item.assistentes;
    } else if (item.tipo === "produto" && item.profissionalId && e.config.comissao_produtos) {
      percentual = e.config.percentual_produtos;
      origem = "produto";
    }

    const fora = permuta[n] + divida[n];
    const valorBase = item.totalCentavos - fora;
    const resultado = calcularComissaoItem({
      valorCentavos: valorBase,
      taxaCentavos: Math.min(taxas[n], valorBase),
      percentual,
      descontarTaxa: e.config.descontar_taxa_cartao,
      assistentes,
      regraAssistente: assistentes.length ? escalarRegra(regraAssistente, valorBase, item.totalCentavos) : null,
    });

    saida.itens.push({
      item_id: item.id,
      snapshot: {
        v: 1,
        percentual,
        origem,
        descontarTaxa: e.config.descontar_taxa_cartao,
        valorCentavos: item.totalCentavos,
        taxaCentavos: taxas[n],
        regraAssistente: assistentes.length ? regraAssistente : null,
        resultado,
        ...(fora > 0 ? { permutaCentavos: permuta[n], dividaCentavos: divida[n], assistentesIds: assistentes } : {}),
      },
    });
    if (item.profissionalId && resultado.comissaoProfissionalCentavos > 0)
      saida.lancamentos.push({
        item_id: item.id,
        profissional_id: item.profissionalId,
        papel: "profissional",
        valor_centavos: resultado.comissaoProfissionalCentavos,
      });
    for (const a of resultado.assistentes) {
      saida.assistentes.push({ item_id: item.id, assistente_id: a.id, valor_centavos: a.valorCentavos });
      if (a.valorCentavos > 0)
        saida.lancamentos.push({ item_id: item.id, profissional_id: a.id, papel: "assistente", valor_centavos: a.valorCentavos });
    }
  });
  return saida;
}

// ---------------------------------------------------------------------------
// Permuta e dívida
// ---------------------------------------------------------------------------

/** valor × num ÷ den, arredondado ao inteiro mais próximo, com números inteiros exatos. */
export function proporcao(valor: number, num: number, den: number): number {
  if (den <= 0) return 0;
  const n = BigInt(valor) * BigInt(num) * BigInt(2) + BigInt(den);
  return Number(n / (BigInt(den) * BigInt(2)));
}

/**
 * Quanto de cada item ficou em permuta e em dívida (na proporção do total da comanda).
 * Nunca passa do valor do item.
 */
export function separarSemComissao(valores: number[], permuta: number, divida: number, total: number) {
  const soma = valores.reduce((a, b) => a + b, 0);
  const foraP = Math.min(proporcao(soma, Math.max(permuta, 0), total), soma);
  const foraD = Math.min(proporcao(soma, Math.max(divida, 0), total), soma - foraP);
  const p = ratearProporcional(foraP, valores);
  const d = ratearProporcional(foraD, valores).map((x, i) => Math.min(x, valores[i] - p[i]));
  return { permuta: p, divida: d };
}

/** Valor fixo por serviço da assistente acompanha a parte do item que gera comissão. */
function escalarRegra(r: RegraAssistente | null, parte: number, inteiro: number): RegraAssistente | null {
  if (!r || r.base !== "valor_fixo" || parte === inteiro) return r;
  return { ...r, valor: proporcao(r.valor, parte, inteiro) };
}

export type ItemLiberacao = { id: string; profissionalId: string | null; snapshot: Snapshot };

export type LancamentoLiberado = Lancamento & {
  snapshot: { v: 1; tipo: "divida_paga"; liberadoCentavos: number; taxaCentavos: number; percentual: number; resultado: ResultadoItem };
};

/**
 * A cliente pagou (parte de) uma dívida: libera a comissão dessa parte.
 * A conta é acumulada: calcula a comissão de tudo o que estava pago antes e de tudo o que fica pago depois,
 * e libera a diferença. Assim a soma de vários recebimentos dá exatamente a comissão da parte em dívida.
 */
export function calcularLiberacaoDivida(e: {
  itens: ItemLiberacao[];
  dividaTotalCentavos: number; // soma dos pagamentos em Dívida da comanda
  quitadoAntesCentavos: number; // quanto a cliente já tinha pago dessa dívida
  taxaAntesCentavos?: number; // taxas do cartão desses recebimentos anteriores
  valorCentavos: number; // este recebimento
  taxaCentavos: number; // taxa do cartão deste recebimento
}): LancamentoLiberado[] {
  const D = e.dividaTotalCentavos;
  const antes = estadoDivida(e.itens, D, Math.min(e.quitadoAntesCentavos, D), e.taxaAntesCentavos ?? 0, e.quitadoAntesCentavos);
  const depois = estadoDivida(
    e.itens,
    D,
    Math.min(e.quitadoAntesCentavos + e.valorCentavos, D),
    (e.taxaAntesCentavos ?? 0) + e.taxaCentavos,
    e.quitadoAntesCentavos + e.valorCentavos,
  );

  const saida: LancamentoLiberado[] = [];
  e.itens.forEach((item, n) => {
    const a = antes[n];
    const d = depois[n];
    const liberado = d.base - a.base;
    if (liberado <= 0) return;
    const snap = {
      v: 1 as const,
      tipo: "divida_paga" as const,
      liberadoCentavos: liberado,
      taxaCentavos: d.taxa - a.taxa,
      percentual: item.snapshot.percentual,
      resultado: d.resultado,
    };
    const prof = d.resultado.comissaoProfissionalCentavos - a.resultado.comissaoProfissionalCentavos;
    if (item.profissionalId && prof > 0)
      saida.push({ item_id: item.id, profissional_id: item.profissionalId, papel: "profissional", valor_centavos: prof, snapshot: snap });
    for (const as of d.resultado.assistentes) {
      const v = as.valorCentavos - (a.resultado.assistentes.find((x) => x.id === as.id)?.valorCentavos ?? 0);
      if (v > 0) saida.push({ item_id: item.id, profissional_id: as.id, papel: "assistente", valor_centavos: v, snapshot: snap });
    }
  });
  return saida;
}

/** Comissão de cada item considerando pago `quitado` da dívida (com `taxa` de cartão sobre `recebido`). */
function estadoDivida(itens: ItemLiberacao[], D: number, quitado: number, taxa: number, recebido: number) {
  const bases = itens.map((i) => {
    const d = i.snapshot.dividaCentavos ?? 0;
    return d > 0 ? proporcao(d, quitado, D) : 0;
  });
  const somaBases = bases.reduce((a, b) => a + b, 0);
  const taxaItens = Math.min(proporcao(taxa, somaBases, Math.max(recebido, 1)), somaBases);
  const taxas = ratearTaxaEntreItens(taxaItens, bases);
  return itens.map((item, n) => {
    const s = item.snapshot;
    const assistentes = bases[n] > 0 ? (s.assistentesIds ?? []) : [];
    const resultado = calcularComissaoItem({
      valorCentavos: bases[n],
      taxaCentavos: taxas[n],
      percentual: s.percentual,
      descontarTaxa: s.descontarTaxa,
      assistentes,
      regraAssistente: assistentes.length ? escalarRegra(s.regraAssistente, bases[n], s.valorCentavos) : null,
    });
    return { base: bases[n], taxa: taxas[n], resultado };
  });
}
