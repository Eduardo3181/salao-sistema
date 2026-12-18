import "server-only"; // usa a chave secreta: nunca vai para o navegador

import { ErroComissao } from "@/lib/comissoes";
import { calcularComanda, calcularLiberacaoDivida, type Snapshot } from "@/lib/comissoes-comanda";
import { CONFIG_VAZIA, type LinhaConfigComissao, type LinhaRegraComissao } from "@/lib/comissoes-config";
import { criarClienteAdmin } from "@/lib/supabase/admin";

export type ResultadoCalculo = { ok: true } | { ok: false; erro: string };

/**
 * Calcula e grava as comissões de uma comanda FECHADA.
 * Só chamar depois de conferir, com o login da pessoa, que ela vê a comanda e que ela é do salão `salaoId`.
 * Se a comanda já estiver calculada, não faz nada. Nunca lança erro: devolve a mensagem.
 */
export async function calcularComissoesDaComanda(salaoId: string, comandaId: string): Promise<ResultadoCalculo> {
  const admin = criarClienteAdmin();
  try {
    const { data: comanda, error: e0 } = await admin
      .from("comandas")
      .select("id, situacao, fechada_em, comissao_calculada_em")
      .eq("id", comandaId)
      .eq("salao_id", salaoId)
      .maybeSingle();
    if (e0 || !comanda) return { ok: false, erro: "Comanda não encontrada." };
    if (comanda.situacao !== "fechada") return { ok: false, erro: "A comissão só é calculada com a comanda fechada." };
    if (comanda.comissao_calculada_em) return { ok: true };

    const [itensR, assistR, pagR, configR, regrasR, cxR] = await Promise.all([
      admin
        .from("comanda_itens")
        .select("id, tipo, servico_id, profissional_id, total_centavos")
        .eq("salao_id", salaoId)
        .eq("comanda_id", comandaId)
        .is("removido_em", null)
        .order("criado_em"),
      admin.from("comanda_item_assistentes").select("item_id, assistente_id, comanda_itens!inner(comanda_id)").eq("salao_id", salaoId).eq("comanda_itens.comanda_id", comandaId),
      // Recebimento de dívida (pago depois) não entra: a comissão dele é liberada à parte.
      // Valor a mais deixado de crédito (17/12/2026) também não: não paga a comanda nem a taxa dela.
      admin
        .from("pagamentos")
        .select("forma, valor_centavos, taxa_centavos")
        .eq("salao_id", salaoId)
        .eq("comanda_id", comandaId)
        .is("removido_em", null)
        .is("quita_divida_de", null)
        .eq("vira_credito", false),
      admin.from("configuracao_comissao").select("*").eq("salao_id", salaoId).maybeSingle(),
      admin.from("regras_comissao").select("profissional_id, servico_id, percentual").eq("salao_id", salaoId),
      // A parte da taxa do cartão que cabe às caixinhas já foi separada ao fechar: não entra no rateio dos itens.
      admin.from("caixinhas").select("taxa_centavos").eq("salao_id", salaoId).eq("comanda_id", comandaId).is("removido_em", null),
    ]);
    const erroLeitura = itensR.error ?? assistR.error ?? pagR.error ?? configR.error ?? regrasR.error ?? cxR.error;
    if (erroLeitura) {
      console.error("calcularComissoes (leitura) falhou:", erroLeitura.code);
      return { ok: false, erro: "Não foi possível ler a comanda para calcular a comissão." };
    }

    const pagamentos = (pagR.data ?? []) as { forma: string; valor_centavos: number; taxa_centavos: number }[];
    const somaForma = (forma: string) => pagamentos.filter((p) => p.forma === forma).reduce((s, p) => s + Number(p.valor_centavos), 0);
    const { data: totalComanda, error: eTotal } = await admin.rpc("total_comanda_servidor", { p_comanda_id: comandaId });
    if (eTotal) {
      console.error("calcularComissoes (total) falhou:", eTotal.code);
      return { ok: false, erro: "Não foi possível ler a comanda para calcular a comissão." };
    }

    const assistentesPorItem = new Map<string, string[]>();
    for (const a of (assistR.data ?? []) as { item_id: string; assistente_id: string }[])
      assistentesPorItem.set(a.item_id, [...(assistentesPorItem.get(a.item_id) ?? []), a.assistente_id]);

    const calculo = calcularComanda({
      itens: (itensR.data ?? []).map((i) => ({
        id: i.id,
        tipo: i.tipo,
        servicoId: i.servico_id,
        profissionalId: i.profissional_id,
        totalCentavos: Number(i.total_centavos),
        assistentes: (assistentesPorItem.get(i.id) ?? []).sort(),
      })),
      taxaTotalCentavos: Math.max(
        0,
        pagamentos.reduce((s, p) => s + Number(p.taxa_centavos), 0) - (cxR.data ?? []).reduce((s, x) => s + Number(x.taxa_centavos), 0),
      ),
      permutaCentavos: somaForma("permuta"),
      dividaCentavos: somaForma("divida"),
      totalComandaCentavos: Number(totalComanda ?? 0),
      config: (configR.data as LinhaConfigComissao | null) ?? CONFIG_VAZIA,
      regras: (regrasR.data ?? []) as LinhaRegraComissao[],
    });

    const { data: gravou, error: e1 } = await admin.rpc("gravar_comissoes", {
      p_comanda_id: comandaId,
      p_fechada_em: comanda.fechada_em,
      p_itens: calculo.itens,
      p_assistentes: calculo.assistentes,
      p_lancamentos: calculo.lancamentos,
    });
    if (e1) {
      console.error("calcularComissoes (gravar) falhou:", e1.code);
      return { ok: false, erro: "Não foi possível gravar a comissão. Tente de novo." };
    }
    if (!gravou) return { ok: false, erro: "A comanda mudou durante o cálculo. Tente de novo." };
    return { ok: true };
  } catch (e) {
    if (e instanceof ErroComissao) return { ok: false, erro: e.message };
    console.error("calcularComissoes falhou:", (e as Error).name);
    return { ok: false, erro: "Não foi possível calcular a comissão. Tente de novo." };
  }
}

/**
 * A cliente pagou (parte de) uma dívida: libera a comissão dessa parte (decisão da dona, 08/12/2026).
 * Só chamar depois de conferir, com o login da pessoa, que o recebimento é do salão `salaoId`.
 * Se já estiver liberada, não faz nada. Nunca lança erro: devolve a mensagem.
 */
export async function liberarComissaoDaDivida(salaoId: string, recebimentoId: string): Promise<ResultadoCalculo> {
  const admin = criarClienteAdmin();
  try {
    const { data: rec, error: e0 } = await admin
      .from("pagamentos")
      .select("id, comanda_id, quita_divida_de, valor_centavos, taxa_centavos, criado_em, removido_em, comissao_calculada_em")
      .eq("id", recebimentoId)
      .eq("salao_id", salaoId)
      .maybeSingle();
    if (e0 || !rec || !rec.quita_divida_de) return { ok: false, erro: "Recebimento não encontrado." };
    if (rec.removido_em || rec.comissao_calculada_em) return { ok: true };

    // A comissão da comanda precisa estar calculada (é dela que vem a regra usada em cada item).
    const { data: cm } = await admin.from("comandas").select("comissao_calculada_em").eq("id", rec.comanda_id).maybeSingle();
    if (!cm?.comissao_calculada_em) {
      const r = await calcularComissoesDaComanda(salaoId, rec.comanda_id);
      if (!r.ok) return r;
    }

    const [itensR, pagR] = await Promise.all([
      admin
        .from("comanda_itens")
        .select("id, profissional_id, regra_snapshot")
        .eq("salao_id", salaoId)
        .eq("comanda_id", rec.comanda_id)
        .is("removido_em", null)
        .order("criado_em"),
      admin
        .from("pagamentos")
        .select("id, forma, valor_centavos, taxa_centavos, quita_divida_de, criado_em")
        .eq("salao_id", salaoId)
        .eq("comanda_id", rec.comanda_id)
        .is("removido_em", null),
    ]);
    if (itensR.error || pagR.error) {
      console.error("liberarComissaoDaDivida (leitura) falhou:", (itensR.error ?? pagR.error)?.code);
      return { ok: false, erro: "Não foi possível ler a comanda para liberar a comissão." };
    }
    const pags = (pagR.data ?? []) as { id: string; forma: string; valor_centavos: number; taxa_centavos: number; quita_divida_de: string | null; criado_em: string }[];
    const dividaTotal = pags.filter((p) => p.forma === "divida" && !p.quita_divida_de).reduce((s, p) => s + Number(p.valor_centavos), 0);
    // Recebimentos anteriores a este (pela ordem em que foram lançados).
    const anteriores = pags.filter(
      (p) => p.quita_divida_de && p.id !== rec.id && (p.criado_em < rec.criado_em || (p.criado_em === rec.criado_em && p.id < rec.id)),
    );
    const quitadoAntes = anteriores.reduce((s, p) => s + Number(p.valor_centavos), 0);
    const taxaAntes = anteriores.reduce((s, p) => s + Number(p.taxa_centavos), 0);

    const lancamentos = calcularLiberacaoDivida({
      itens: ((itensR.data ?? []) as { id: string; profissional_id: string | null; regra_snapshot: Snapshot | null }[])
        .filter((i) => i.regra_snapshot)
        .map((i) => ({ id: i.id, profissionalId: i.profissional_id, snapshot: i.regra_snapshot as Snapshot })),
      dividaTotalCentavos: dividaTotal,
      quitadoAntesCentavos: quitadoAntes,
      taxaAntesCentavos: taxaAntes,
      valorCentavos: Number(rec.valor_centavos),
      taxaCentavos: Number(rec.taxa_centavos),
    });

    const { data: gravou, error: e1 } = await admin.rpc("gravar_comissoes_quitacao", { p_quitacao_id: rec.id, p_lancamentos: lancamentos });
    if (e1) {
      console.error("liberarComissaoDaDivida (gravar) falhou:", e1.code);
      return { ok: false, erro: "Não foi possível liberar a comissão. Tente de novo." };
    }
    if (!gravou) return { ok: false, erro: "O recebimento mudou durante o cálculo. Tente de novo." };
    return { ok: true };
  } catch (e) {
    if (e instanceof ErroComissao) return { ok: false, erro: e.message };
    console.error("liberarComissaoDaDivida falhou:", (e as Error).name);
    return { ok: false, erro: "Não foi possível liberar a comissão. Tente de novo." };
  }
}
