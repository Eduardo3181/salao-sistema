import type { SupabaseClient } from "@supabase/supabase-js";
import { NOME_FORMA, type FormaPagamento } from "@/lib/comandas";
import { formatarDuracao, formatarReais } from "@/lib/dinheiro";

export type Perfil = "dono" | "recepcao" | "profissional" | "assistente";

export const NOME_PERFIL: Record<Perfil, string> = {
  dono: "Gestor",
  recepcao: "Recepção",
  profissional: "Profissional",
  assistente: "Assistente",
};

export type MeuSalao = { salaoId: string; nome: string; perfil: Perfil; trocarSenha: boolean };

export type MembroEquipe = {
  id: string;
  user_id: string;
  nome: string | null;
  email: string;
  perfil: Perfil;
  ativo: boolean;
  trocar_senha: boolean;
};

/**
 * Salão do usuário logado. A RLS garante que só vêm salões dele.
 * Por enquanto usa o primeiro salão (troca de salão fica para depois).
 */
export async function buscarMeuSalao(supabase: SupabaseClient, userId: string): Promise<MeuSalao | null> {
  const { data } = await supabase
    .from("usuarios_salao")
    .select("salao_id, perfil, trocar_senha, criado_em, saloes(nome)")
    .eq("user_id", userId)
    .eq("ativo", true)
    .order("criado_em", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!data) return null;
  const salao = data.saloes as unknown as { nome: string } | null;
  return {
    salaoId: data.salao_id,
    nome: salao?.nome ?? "",
    perfil: data.perfil as Perfil,
    trocarSenha: Boolean(data.trocar_senha),
  };
}

export type RegistroAuditoria = {
  id: number;
  entidade_id?: string | null;
  user_id: string | null;
  acao: string;
  entidade: string;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  em: string;
};

/**
 * Registro de atividades da tela Início: só correções e ações sensíveis (pedido da dona, 11/12/2026).
 * Aparece: reabertura e cancelamento de comanda, desconto, serviço excluído/trocado/com valor alterado,
 * pagamento excluído, reabertura de caixa e mudanças de comissão, configuração e preço.
 * Não aparece: agenda, cadastros, abrir/fechar comanda, lançar serviço, pagamentos normais e o dia a dia do caixa.
 * A auditoria completa continua guardada no banco.
 */
export const ENTIDADES_ESSENCIAIS = [
  "comandas",
  "comanda_itens",
  "pagamentos",
  "caixas",
  "regras_comissao",
  "configuracao_comissao",
  "taxas_cartao",
  "configuracao_salao",
  "configuracao_online",
  "profissional_servicos",
  "servicos",
  "produtos",
] as const;

export function atividadeEssencial(r: RegistroAuditoria): boolean {
  if (!(ENTIDADES_ESSENCIAIS as readonly string[]).includes(r.entidade)) return false;
  const a = r.antes ?? {};
  const d = r.depois ?? {};
  const mudou = (c: string) => JSON.stringify(a[c] ?? null) !== JSON.stringify(d[c] ?? null);
  if (r.acao === "insert" && r.entidade !== "regras_comissao" && r.entidade !== "taxas_cartao") return false;
  switch (r.entidade) {
    case "comandas":
      // reabrir (fechada -> aberta), cancelar e desconto; fechar não aparece
      return (a.situacao === "fechada" && d.situacao === "aberta") || (mudou("situacao") && d.situacao === "cancelada") || mudou("desconto_centavos");
    case "comanda_itens":
      // serviço excluído, trocado ou com valor alterado
      return r.acao === "delete" || (!a.removido_em && Boolean(d.removido_em)) || mudou("servico_id") || mudou("produto_id") || mudou("total_centavos");
    case "pagamentos":
      return r.acao === "delete" || (!a.removido_em && Boolean(d.removido_em));
    case "caixas":
      return a.situacao === "fechado" && d.situacao === "aberto";
    case "servicos":
    case "produtos":
      return r.acao === "update" && (mudou("preco_centavos") || mudou("custo_centavos"));
    default:
      return true; // comissão, taxas de cartão e configurações do salão
  }
}

/**
 * Frase em português para um registro da auditoria.
 * nomesClientes: nome ATUAL de cada cliente (a auditoria de clientes não guarda dados pessoais).
 * nomesProfissionais: nome de cada profissional (para a agenda e os bloqueios).
 */
export function descreverAuditoria(
  r: RegistroAuditoria,
  nomesClientes?: Map<string, string>,
  nomesProfissionais?: Map<string, string>,
  comandas?: ContextoComandas,
): string {
  const agenda = descreverAgenda(r, nomesClientes, nomesProfissionais);
  if (agenda) return agenda;
  // Ficha da cliente (08/12/2026): o histórico nunca guarda o texto da anotação nem a origem do crédito/débito.
  if (r.entidade === "clientes_anotacoes") {
    const cid = (r.depois?.cliente_id ?? r.antes?.cliente_id) as string | undefined;
    const quem = (cid && nomesClientes?.get(cid)) || "uma cliente";
    if (r.acao === "insert") return `Anotação escrita na ficha de ${quem}`;
    if (r.acao === "delete") return `Anotação apagada da ficha de ${quem}`;
    return `Anotação editada na ficha de ${quem}`;
  }
  if (r.entidade === "clientes_lembretes") {
    const cid = (r.depois?.cliente_id ?? r.antes?.cliente_id) as string | undefined;
    const quem = (cid && nomesClientes?.get(cid)) || "uma cliente";
    const d = String(r.depois?.data ?? r.antes?.data ?? "").split("-").reverse().join("/");
    if (r.acao === "insert") return `Lembrete de retorno para ${d} criado na ficha de ${quem}`;
    if (r.acao === "delete") return `Lembrete de retorno de ${d} apagado da ficha de ${quem}`;
    return `Lembrete de retorno de ${quem} marcado como avisado`;
  }
  if (r.entidade === "clientes_saldo") {
    const x = r.depois ?? r.antes;
    const cid = x?.cliente_id as string | undefined;
    const quem = (cid && nomesClientes?.get(cid)) || "uma cliente";
    const texto = `${x?.tipo === "credito" ? "Crédito" : "Débito"} de ${formatarReais(Number(x?.valor_centavos ?? 0))} na ficha de ${quem}`;
    if (r.acao === "insert") return `${texto} lançado`;
    if (!r.antes?.removido_em && r.depois?.removido_em) return `${texto} removido. Motivo: ${r.depois?.motivo_remocao ?? ""}`;
    return `${texto} alterado`;
  }

  if (r.entidade === "saloes" && r.acao === "insert") return `Salão criado: "${r.depois?.nome}"`;
  if (r.entidade === "saloes" && r.acao === "delete") return `Salão apagado: "${r.antes?.nome ?? ""}"`;
  if (r.entidade === "saloes" && r.acao === "update") {
    if (r.antes?.nome !== r.depois?.nome) return `Nome do salão alterado de "${r.antes?.nome}" para "${r.depois?.nome}"`;
    return "Dados do salão alterados";
  }
  if (r.entidade === "usuarios_salao") {
    const perfil = NOME_PERFIL[(r.depois?.perfil ?? r.antes?.perfil) as Perfil] ?? "";
    const nome = (r.depois?.nome ?? r.antes?.nome) as string | null | undefined;
    const quem = nome ? nome : "uma pessoa";
    if (r.acao === "insert" && !nome && (r.depois?.perfil as string) === "dono") return "Gestor do salão cadastrado";
    if (r.acao === "insert" && !nome) return `Pessoa adicionada à equipe como ${perfil}`;
    if (r.acao === "insert") return `${quem} adicionado(a) à equipe como ${perfil}`;
    if (r.acao === "delete") return `${nome ?? "Uma pessoa"} removido(a) da equipe (era ${perfil})`;
    if (r.antes?.ativo === true && r.depois?.ativo === false) return `Acesso de ${quem} retirado`;
    if (r.antes?.ativo === false && r.depois?.ativo === true) return `Acesso de ${quem} devolvido`;
    if (r.antes?.trocar_senha === true && r.depois?.trocar_senha === false)
      return `${quem} trocou a senha provisória`;
    return `Acesso de ${quem} alterado (${perfil})`;
  }
  if (r.entidade === "categorias_servico") {
    const nome = r.depois?.nome ?? r.antes?.nome;
    if (r.acao === "insert") return `Categoria criada: "${nome}"`;
    if (r.antes?.ativo === true && r.depois?.ativo === false) return `Categoria "${nome}" desativada`;
    if (r.antes?.ativo === false && r.depois?.ativo === true) return `Categoria "${nome}" reativada`;
    if (r.antes?.nome !== r.depois?.nome) return `Categoria renomeada de "${r.antes?.nome}" para "${r.depois?.nome}"`;
    return `Categoria "${nome}" alterada`;
  }
  if (r.entidade === "servicos") {
    const nome = r.depois?.nome ?? r.antes?.nome;
    const preco = (v: unknown) => formatarReais(Number(v));
    if (r.acao === "insert")
      return `Serviço criado: "${nome}" (${formatarDuracao(Number(r.depois?.duracao_min))}, ${preco(r.depois?.preco_centavos)})`;
    if (r.antes?.ativo === true && r.depois?.ativo === false) return `Serviço "${nome}" desativado`;
    if (r.antes?.ativo === false && r.depois?.ativo === true) return `Serviço "${nome}" reativado`;
    const mudancas: string[] = [];
    if (r.antes?.nome !== r.depois?.nome) mudancas.push(`nome de "${r.antes?.nome}" para "${r.depois?.nome}"`);
    if (Number(r.antes?.preco_centavos) !== Number(r.depois?.preco_centavos))
      mudancas.push(`preço de ${preco(r.antes?.preco_centavos)} para ${preco(r.depois?.preco_centavos)}`);
    if (Number(r.antes?.duracao_min) !== Number(r.depois?.duracao_min))
      mudancas.push(
        `duração de ${formatarDuracao(Number(r.antes?.duracao_min))} para ${formatarDuracao(Number(r.depois?.duracao_min))}`,
      );
    if (r.antes?.categoria_id !== r.depois?.categoria_id) mudancas.push("categoria");
    return mudancas.length ? `Serviço "${nome}": ${mudancas.join(", ")}` : `Serviço "${nome}" alterado`;
  }
  if (r.entidade === "produtos") {
    const nome = r.depois?.nome ?? r.antes?.nome;
    const valor = (v: unknown) => (v === null || v === undefined ? "sem custo" : formatarReais(Number(v)));
    if (r.acao === "insert") return `Produto criado: "${nome}" (${valor(r.depois?.preco_centavos)})`;
    if (r.antes?.ativo === true && r.depois?.ativo === false) return `Produto "${nome}" desativado`;
    if (r.antes?.ativo === false && r.depois?.ativo === true) return `Produto "${nome}" reativado`;
    const mudancas: string[] = [];
    if (r.antes?.nome !== r.depois?.nome) mudancas.push(`nome de "${r.antes?.nome}" para "${r.depois?.nome}"`);
    if (Number(r.antes?.preco_centavos) !== Number(r.depois?.preco_centavos))
      mudancas.push(`preço de ${valor(r.antes?.preco_centavos)} para ${valor(r.depois?.preco_centavos)}`);
    if ((r.antes?.custo_centavos ?? null) !== (r.depois?.custo_centavos ?? null))
      mudancas.push(`custo de ${valor(r.antes?.custo_centavos)} para ${valor(r.depois?.custo_centavos)}`);
    return mudancas.length ? `Produto "${nome}": ${mudancas.join(", ")}` : `Produto "${nome}" alterado`;
  }
  if (r.entidade === "profissionais") {
    const nome = r.depois?.nome ?? r.antes?.nome;
    const tipo = (t: unknown) => (t === "assistente" ? "assistente" : "profissional");
    if (r.acao === "insert") return `${nome} cadastrado(a) como ${tipo(r.depois?.tipo)}`;
    if (r.antes?.ativo === true && r.depois?.ativo === false) return `${nome} desativado(a)`;
    if (r.antes?.ativo === false && r.depois?.ativo === true) return `${nome} reativado(a)`;
    const mudancas: string[] = [];
    if (r.antes?.nome !== r.depois?.nome) mudancas.push(`nome de "${r.antes?.nome}" para "${r.depois?.nome}"`);
    if (r.antes?.tipo !== r.depois?.tipo) mudancas.push(`passou a ${tipo(r.depois?.tipo)}`);
    if (r.antes?.user_id !== r.depois?.user_id) mudancas.push(r.depois?.user_id ? "ligado(a) a uma conta" : "desligado(a) da conta");
    if (!mudancas.length && r.antes?.ordem !== r.depois?.ordem) return `${nome} mudou de posição na agenda`;
    return mudancas.length ? `${nome}: ${mudancas.join(", ")}` : `${nome} alterado(a)`;
  }
  if (r.entidade === "clientes") {
    const nome = (r.entidade_id && nomesClientes?.get(r.entidade_id)) || "cliente removida";
    if (r.acao === "exportar") {
      if (!r.entidade_id) {
        const q = Number(r.depois?.quantidade ?? 0);
        return `Lista de clientes baixada (${q} ${q === 1 ? "cliente" : "clientes"})`;
      }
      return `Dados de ${nome} baixados para entregar ao cliente (LGPD)`;
    }
    if (r.acao === "insert") return `Cliente cadastrada: ${nome}`;
    if (((r.depois?.campos_alterados as string[] | undefined) ?? []).includes("removido_em"))
      return "Dados pessoais de um cliente apagados a pedido dele (LGPD)";
    if (r.antes?.ativo === true && r.depois?.ativo === false) return `Cliente desativada: ${nome}`;
    if (r.antes?.ativo === false && r.depois?.ativo === true) return `Cliente reativada: ${nome}`;
    const campos = ((r.depois?.campos_alterados as string[] | undefined) ?? []).map((c) => NOME_CAMPO_CLIENTE[c] ?? c);
    return campos.length ? `Ficha de ${nome} alterada (${campos.join(", ")})` : `Ficha de ${nome} alterada`;
  }
  if (r.entidade === "configuracao_salao") {
    const frases: string[] = [];
    const mudou = (c: string) => r.acao === "insert" || r.antes?.[c] !== r.depois?.[c];
    if (mudou("profissionais_editam_clientes"))
      frases.push(`profissionais ${r.depois?.profissionais_editam_clientes ? "agora podem" : "não podem mais"} cadastrar e alterar clientes`);
    if (mudou("exigir_motivo_cancelamento") && r.depois?.exigir_motivo_cancelamento !== undefined)
      frases.push(`motivo ao cancelar ${r.depois?.exigir_motivo_cancelamento ? "passa a ser exigido" : "deixa de ser exigido"}`);
    if (mudou("profissionais_alteram_preco") && r.depois?.profissionais_alteram_preco !== undefined)
      frases.push(`profissionais ${r.depois?.profissionais_alteram_preco ? "agora podem" : "não podem mais"} mudar preço e dar desconto na comanda`);
    if (mudou("profissionais_recebem_pagamento") && r.depois?.profissionais_recebem_pagamento !== undefined)
      frases.push(`profissionais ${r.depois?.profissionais_recebem_pagamento ? "agora podem" : "não podem mais"} receber pagamentos`);
    if (mudou("profissionais_veem_clientes_sumidas") && r.depois?.profissionais_veem_clientes_sumidas !== undefined)
      frases.push(`profissionais ${r.depois?.profissionais_veem_clientes_sumidas ? "agora veem" : "não veem mais"} as clientes que sumiram`);
    return frases.length ? `Configuração: ${frases.join("; ")}` : "Configurações do salão alteradas";
  }
  if (r.entidade === "configuracao_comissao") {
    const pct = (v: unknown) => `${Math.floor(Number(v) / 100)},${String(Number(v) % 100).padStart(2, "0")}%`.replace(",00%", "%");
    if (r.acao === "insert") return `Comissões configuradas: padrão do salão ${pct(r.depois?.percentual_padrao)}`;
    const m: string[] = [];
    if (r.antes?.percentual_padrao !== r.depois?.percentual_padrao)
      m.push(`padrão de ${pct(r.antes?.percentual_padrao)} para ${pct(r.depois?.percentual_padrao)}`);
    if (r.antes?.descontar_taxa_cartao !== r.depois?.descontar_taxa_cartao)
      m.push(r.depois?.descontar_taxa_cartao ? "passa a descontar a taxa do cartão" : "deixa de descontar a taxa do cartão");
    if (r.antes?.comissao_produtos !== r.depois?.comissao_produtos || r.antes?.percentual_produtos !== r.depois?.percentual_produtos)
      m.push(r.depois?.comissao_produtos ? `produtos com ${pct(r.depois?.percentual_produtos)}` : "produtos sem comissão");
    if (
      r.antes?.assistente_base !== r.depois?.assistente_base ||
      r.antes?.assistente_valor !== r.depois?.assistente_valor ||
      r.antes?.assistente_quem_paga !== r.depois?.assistente_quem_paga ||
      r.antes?.assistente_percentual_profissional !== r.depois?.assistente_percentual_profissional
    )
      m.push(r.depois?.assistente_base ? "regra dos assistentes alterada" : "sem regra de assistentes");
    if (r.acao === "update" && r.antes?.caixinha_taxa !== r.depois?.caixinha_taxa)
      m.push(r.depois?.caixinha_taxa === "profissional" ? "taxa do cartão da caixinha sai do profissional" : "taxa do cartão da caixinha fica com o salão");
    if (r.acao === "update" && r.antes?.caixinha_repasse !== r.depois?.caixinha_repasse)
      m.push(r.depois?.caixinha_repasse === "caixa" ? "caixinha paga na hora, pelo caixa" : "caixinha paga junto com a comissão");
    return m.length ? `Comissões: ${m.join("; ")}` : "Comissões: configuração salva";
  }
  if (r.entidade === "regras_comissao") {
    const x = r.depois ?? r.antes;
    const pct = (v: unknown) => `${Math.floor(Number(v) / 100)},${String(Number(v) % 100).padStart(2, "0")}%`.replace(",00%", "%");
    const alvo = x?.profissional_id && x?.servico_id ? "profissional em um serviço" : x?.profissional_id ? "profissional" : "serviço";
    if (r.acao === "delete") return `Exceção de comissão (${alvo}) removida`;
    if (r.acao === "insert") return `Exceção de comissão (${alvo}): ${pct(r.depois?.percentual)}`;
    return `Exceção de comissão (${alvo}): de ${pct(r.antes?.percentual)} para ${pct(r.depois?.percentual)}`;
  }
  if (r.entidade === "pagamentos_comissao") {
    const x = r.depois ?? r.antes;
    const valor = formatarReais(Number(x?.valor_centavos ?? 0));
    if (r.acao === "insert")
      return Number(x?.desconto_vales_centavos ?? 0) > 0
        ? `Pagamento de comissão registrado: ${valor} (vale descontado ${formatarReais(Number(x?.desconto_vales_centavos))})`
        : `Pagamento de comissão registrado: ${valor}`;
    if (!r.antes?.cancelado_em && r.depois?.cancelado_em) return `Pagamento de comissão cancelado (${valor}): ${r.depois?.motivo_cancelamento ?? ""}`;
    return `Pagamento de comissão alterado (${valor})`;
  }
  if (r.entidade === "despesas") {
    const x = r.depois ?? r.antes;
    const nome = `${x?.descricao ?? "despesa"} (${formatarReais(Number(x?.valor_centavos ?? 0))})`;
    if (r.acao === "insert") return x?.fixa_id ? `Conta da despesa fixa gerada: ${nome}` : `Despesa registrada: ${nome}`;
    if (!r.antes?.cancelado_em && r.depois?.cancelado_em) return `Despesa cancelada: ${nome}. Motivo: ${r.depois?.motivo_cancelamento ?? ""}`;
    if (!r.antes?.pago_em && r.depois?.pago_em) return `Despesa paga: ${nome}`;
    if (r.antes?.pago_em && !r.depois?.pago_em) return `Pagamento de despesa desfeito: ${nome}`;
    return `Despesa alterada: ${nome}`;
  }
  if (r.entidade === "despesas_fixas") {
    const x = r.depois ?? r.antes;
    const nome = `${x?.descricao ?? "despesa fixa"} (${formatarReais(Number(x?.valor_centavos ?? 0))})`;
    if (r.acao === "insert") return `Despesa fixa criada: ${nome}, todo dia ${x?.dia_vencimento}`;
    if (r.antes?.ativa && !r.depois?.ativa) return `Despesa fixa encerrada: ${nome}`;
    return `Despesa fixa alterada: ${nome}`;
  }
  if (r.entidade === "categorias_despesa") {
    const x = r.depois ?? r.antes;
    if (r.acao === "insert") return `Categoria de despesa criada: ${x?.nome ?? ""}`;
    if (r.antes?.ativo !== r.depois?.ativo) return `Categoria de despesa ${r.depois?.ativo ? "reativada" : "desativada"}: ${x?.nome ?? ""}`;
    return `Categoria de despesa alterada: ${x?.nome ?? ""}`;
  }
  if (r.entidade === "caixas") {
    const x = r.depois ?? r.antes;
    const dia = String(x?.data ?? "").split("-").reverse().join("/");
    if (r.acao === "insert") return `Caixa de ${dia} aberto com troco de ${formatarReais(Number(x?.troco_inicial_centavos ?? 0))}`;
    if (r.antes?.situacao === "aberto" && r.depois?.situacao === "fechado") {
      const dif = Number(r.depois?.contado_centavos ?? 0) - Number(r.depois?.esperado_centavos ?? 0);
      return dif === 0
        ? `Caixa de ${dia} fechado, sem diferença`
        : `Caixa de ${dia} fechado com diferença de ${formatarReais(dif)}: ${r.depois?.motivo_diferenca ?? ""}`;
    }
    if (r.antes?.situacao === "fechado" && r.depois?.situacao === "aberto") return `Caixa de ${dia} reaberto: ${r.depois?.motivo_reabertura ?? ""}`;
    return `Caixa de ${dia} alterado`;
  }
  if (r.entidade === "caixa_movimentos") {
    const x = r.depois ?? r.antes;
    const nome = x?.tipo === "retirada" ? "Retirada" : "Reforço";
    const valor = formatarReais(Number(x?.valor_centavos ?? 0));
    if (r.acao === "insert") return `${nome} no caixa: ${valor} (${x?.motivo ?? ""})`;
    if (!r.antes?.cancelado_em && r.depois?.cancelado_em) return `${nome} de ${valor} cancelada: ${r.depois?.motivo_cancelamento ?? ""}`;
    return `${nome} de ${valor} alterada`;
  }
  if (r.entidade === "vales") {
    const x = r.depois ?? r.antes;
    const valor = formatarReais(Number(x?.valor_centavos ?? 0));
    if (r.acao === "insert") return `Vale registrado: ${valor}`;
    if (!r.antes?.cancelado_em && r.depois?.cancelado_em) return `Vale cancelado (${valor}): ${r.depois?.motivo_cancelamento ?? ""}`;
    return `Vale alterado (${valor})`;
  }
  if (r.entidade === "taxas_cartao") {
    const t = r.depois ?? r.antes;
    const nome = t?.forma === "debito" ? "débito" : t?.forma === "credito_vista" ? "crédito à vista" : `crédito ${t?.parcelas}x`;
    const pct = (v: unknown) => `${Math.floor(Number(v) / 100)},${String(Number(v) % 100).padStart(2, "0")}%`;
    if (r.acao === "delete") return `Taxa do ${nome} removida`;
    if (r.acao === "insert") return `Taxa do ${nome}: ${pct(r.depois?.taxa_centesimos)}`;
    return `Taxa do ${nome}: de ${pct(r.antes?.taxa_centesimos)} para ${pct(r.depois?.taxa_centesimos)}`;
  }
  if (r.entidade === "horarios_funcionamento") {
    const linha = r.depois ?? r.antes;
    const dia = DIAS_SEMANA_REGISTRO[Number(linha?.dia_semana)] ?? "";
    const quem = linha?.profissional_id ? "Horário de trabalho de uma profissional" : "Horário do salão";
    if (r.acao === "delete") return `${quem}: ${dia} fechado`;
    return `${quem}: ${dia} ${String(r.depois?.abre).slice(0, 5)}–${String(r.depois?.fecha).slice(0, 5)}`;
  }
  if (r.entidade === "profissional_servicos") {
    const linha = r.depois ?? r.antes;
    const quem = (linha?.profissional_id && nomesProfissionais?.get(String(linha.profissional_id))) || "Profissional";
    const antes = Array.isArray(r.antes?.servicos) ? (r.antes.servicos as unknown[]).length : null;
    const depois = Array.isArray(r.depois?.servicos) ? (r.depois.servicos as unknown[]).length : null;
    if (antes !== null && depois !== null && antes !== depois) return `${quem}: serviços que faz alterados (de ${antes} para ${depois})`;
    return `${quem}: serviços, duração ou preço próprio alterados`;
  }
  if (r.entidade === "configuracao_online") {
    if (r.acao === "insert") return "Link de agendamento online criado";
    if (r.antes?.ativo !== r.depois?.ativo) return r.depois?.ativo ? "Link de agendamento online ligado" : "Link de agendamento online desligado";
    if (r.antes?.slug !== r.depois?.slug) return `Endereço do link online trocado para ${r.depois?.slug}`;
    return "Configuração do agendamento online alterada";
  }
  if (r.entidade === "consentimentos_whatsapp") {
    const id = r.depois?.cliente_id as string | undefined;
    const nome = (id && nomesClientes?.get(id)) || "cliente removida";
    return `WhatsApp: ${nome} ${r.depois?.aceitou ? "aceitou receber mensagens" : "não aceitou receber mensagens"}`;
  }
  const comanda = descreverComanda(r, nomesProfissionais, comandas);
  if (comanda) return comanda;
  return `${r.acao} em ${r.entidade}`;
}

const DIAS_SEMANA_REGISTRO = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const NOME_CAMPO_CLIENTE: Record<string, string> = {
  nome: "nome",
  telefone: "telefone",
  nascimento: "nascimento",
  observacoes: "observações",
  ativo: "situação",
};

/** Data e hora no horário de Brasília. */
export function dataHoraBrasil(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}

const SITUACAO: Record<string, string> = {
  agendado: "agendado",
  confirmado: "confirmado",
  chegou: "cliente chegou",
  concluido: "concluído",
  faltou: "faltou",
  cancelado: "cancelado",
};
const MOTIVO: Record<string, string> = {
  cliente_desmarcou: "cliente desmarcou",
  salao_desmarcou: "salão desmarcou",
  outro: "outro motivo",
};

/** "2026-11-18T13:00:00+00:00" -> "18/11 às 10:00" (horário de Brasília). */
function quando(iso: unknown): string {
  if (typeof iso !== "string") return "";
  const d = new Date(iso);
  const dia = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(d);
  const hora = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(d);
  return `${dia} às ${hora}`;
}

/** Frases da agenda (agendamentos, serviços marcados, bloqueios). Devolve null se não for da agenda. */
function descreverAgenda(
  r: RegistroAuditoria,
  nomesClientes?: Map<string, string>,
  nomesProfissionais?: Map<string, string>,
): string | null {
  const cliente = (id: unknown) => (typeof id === "string" && nomesClientes?.get(id)) || "cliente removida";
  const prof = (id: unknown) => (typeof id === "string" && nomesProfissionais?.get(id)) || "profissional";

  if (r.entidade === "agendamentos") {
    const nome = cliente(r.depois?.cliente_id ?? r.antes?.cliente_id);
    if (r.acao === "insert") return `Agendamento criado para ${nome}`;
    const s = String(r.depois?.situacao);
    if (r.antes?.situacao !== r.depois?.situacao) {
      const motivo = s === "cancelado" && r.depois?.motivo_cancelamento ? ` (${MOTIVO[String(r.depois.motivo_cancelamento)]})` : "";
      return `Agendamento de ${nome}: ${SITUACAO[s] ?? s}${motivo}`;
    }
    return `Agendamento de ${nome} alterado`;
  }
  if (r.entidade === "agendamento_itens") {
    if (r.acao === "insert") return `Horário marcado com ${prof(r.depois?.profissional_id)}: ${quando(r.depois?.inicio)}`;
    if (r.acao === "delete") return `Serviço retirado da agenda de ${prof(r.antes?.profissional_id)}: ${quando(r.antes?.inicio)}`;
    const trocou = r.antes?.profissional_id !== r.depois?.profissional_id;
    return `Horário remarcado de ${quando(r.antes?.inicio)} para ${quando(r.depois?.inicio)}${
      trocou ? `, agora com ${prof(r.depois?.profissional_id)}` : ""
    }`;
  }
  if (r.entidade === "bloqueios") {
    const b = r.depois ?? r.antes;
    const alvo = b?.profissional_id ? `agenda de ${prof(b.profissional_id)}` : "salão inteiro";
    const motivo = b?.motivo ? ` (${b.motivo})` : "";
    const periodo = `${quando(b?.inicio)} até ${quando(b?.fim)}`;
    return r.acao === "delete" ? `Bloqueio removido: ${alvo}, ${periodo}` : `Bloqueio: ${alvo}, ${periodo}${motivo}`;
  }
  if (r.entidade === "assistentes_profissionais") {
    const a = r.depois ?? r.antes;
    return r.acao === "delete"
      ? `${prof(a?.assistente_id)} não ajuda mais ${prof(a?.profissional_id)}`
      : `${prof(a?.assistente_id)} passa a ajudar ${prof(a?.profissional_id)}`;
  }
  return null;
}

/**
 * Nomes para as frases das comandas (a auditoria guarda só os ids):
 * clienteDaComanda: id da comanda -> nome atual do cliente;
 * nomeServicoProduto: id do serviço ou produto -> nome;
 * itens: id do item -> nome do serviço/produto e id da comanda (para os assistentes do item).
 */
export type ContextoComandas = {
  clienteDaComanda?: Map<string, string>;
  nomeServicoProduto?: Map<string, string>;
  itens?: Map<string, { nome: string; comandaId: string }>;
};


/** Frases das comandas, itens, assistentes do item e pagamentos. Devolve null se não for de comanda. */
function descreverComanda(r: RegistroAuditoria, nomesProfissionais?: Map<string, string>, c?: ContextoComandas): string | null {
  const x = r.depois ?? r.antes;
  const a = r.antes ?? {};
  const d = r.depois ?? {};
  const prof = (id: unknown) => (typeof id === "string" && nomesProfissionais?.get(id)) || "profissional";
  const reais = (v: unknown) => formatarReais(Number(v ?? 0));
  /** "comanda de Maria" (ou "comanda" se o cliente não for conhecido). */
  const comandaDe = (comandaId: unknown) => {
    const nome = typeof comandaId === "string" ? c?.clienteDaComanda?.get(comandaId) : undefined;
    return nome ? `comanda de ${nome}` : "comanda";
  };

  if (r.entidade === "comandas") {
    const cm = comandaDe(r.entidade_id ?? x?.id);
    const Cm = cm.charAt(0).toUpperCase() + cm.slice(1);
    if (r.acao === "insert") return cm === "comanda" ? "Comanda aberta" : `Comanda aberta para ${cm.slice("comanda de ".length)}`;
    if (a.situacao !== d.situacao) {
      if (d.situacao === "fechada") return `${Cm} fechada`;
      if (d.situacao === "cancelada") return `${Cm} cancelada. Motivo: ${d.motivo_cancelamento ?? ""}`;
      if (d.situacao === "aberta") return `${Cm} reaberta. Motivo: ${d.motivo_reabertura ?? ""}`;
    }
    if (a.desconto_centavos !== d.desconto_centavos) return `Desconto na ${cm}: de ${reais(a.desconto_centavos)} para ${reais(d.desconto_centavos)}`;
    if (!a.comissao_calculada_em && d.comissao_calculada_em) return `Comissões calculadas na ${cm}`;
    if (a.comissao_calculada_em && !d.comissao_calculada_em) return `Comissões desfeitas na ${cm}`;
    return `${Cm} alterada`;
  }

  if (r.entidade === "comanda_itens") {
    const idItem = x?.servico_id ?? x?.produto_id;
    const nomeItem = (typeof idItem === "string" && c?.nomeServicoProduto?.get(idItem)) || (x?.tipo === "produto" ? "Produto" : "Serviço");
    const item = Number(x?.quantidade ?? 1) > 1 ? `${x?.quantidade}x ${nomeItem}` : nomeItem;
    const cm = comandaDe(x?.comanda_id);
    const quem = x?.profissional_id ? `, com ${prof(x.profissional_id)}` : "";
    if (r.acao === "insert") return `${item} lançado na ${cm} (${reais(x?.total_centavos)}${quem})`;
    if (!a.removido_em && d.removido_em) return `${item} excluído da ${cm}. Motivo: ${d.motivo_remocao ?? ""}`;
    if (a.comanda_id && d.comanda_id && a.comanda_id !== d.comanda_id) return `${item} passou para outra ${cm} (comandas juntadas)`;
    if (a.servico_id && d.servico_id && a.servico_id !== d.servico_id) {
      const antes = (typeof a.servico_id === "string" && c?.nomeServicoProduto?.get(a.servico_id)) || "outro serviço";
      return `${antes} trocado por ${nomeItem} na ${cm} (${reais(a.total_centavos)} para ${reais(d.total_centavos)})`;
    }
    if (a.total_centavos !== d.total_centavos) return `${item} na ${cm}: valor de ${reais(a.total_centavos)} para ${reais(d.total_centavos)}`;
    if (JSON.stringify(a.regra_snapshot) !== JSON.stringify(d.regra_snapshot))
      return d.regra_snapshot ? `Comissão de ${item} calculada (${cm})` : `Comissão de ${item} desfeita (${cm})`;
    return `${item} alterado na ${cm}`;
  }

  if (r.entidade === "comanda_item_assistentes") {
    const info = typeof x?.item_id === "string" ? c?.itens?.get(x.item_id) : undefined;
    const servico = info?.nome ?? "um serviço";
    const cm = comandaDe(info?.comandaId);
    const assistente = prof(x?.assistente_id);
    if (r.acao === "insert") return `${assistente} incluído(a) como assistente em ${servico} (${cm})`;
    if (r.acao === "delete") return `${assistente} retirado(a) como assistente de ${servico} (${cm})`;
    if (a.valor_centavos !== d.valor_centavos)
      return d.valor_centavos == null
        ? `Comissão de ${assistente} como assistente em ${servico} desfeita (${cm})`
        : `Comissão de ${assistente} como assistente em ${servico}: ${reais(d.valor_centavos)} (${cm})`;
    return `${assistente} como assistente em ${servico}: alterado (${cm})`;
  }

  if (r.entidade === "caixinhas") {
    // Caixinha (07/12/2026): para quem e quanto; a regra (taxa e repasse) é gravada quando a comanda fecha.
    const cm = comandaDe(x?.comanda_id);
    const texto = `Caixinha de ${reais(x?.valor_centavos)} para ${prof(x?.profissional_id)}`;
    if (r.acao === "insert") return `${texto} (${cm})`;
    if (!a.repasse && d.repasse) {
      const recebe = Number(d.repasse_centavos) !== Number(d.valor_centavos) ? `, recebe ${reais(d.repasse_centavos)}` : "";
      return `${texto}: ${cm} fechada, ${d.repasse === "caixa" ? "paga pelo caixa" : "vai junto com a comissão"}${recebe}`;
    }
    if (a.repasse && !d.repasse) return `${texto}: ${cm} reaberta, a caixinha volta a ficar em aberto`;
    if (!a.removido_em && d.removido_em) return `${texto} removida (${cm}). Motivo: ${d.motivo_remocao ?? ""}`;
    if (a.comanda_id && d.comanda_id && a.comanda_id !== d.comanda_id) return `${texto} passou para outra ${cm} (comandas juntadas)`;
    return `${texto} alterada (${cm})`;
  }

  if (r.entidade === "pagamentos") {
    const forma = (NOME_FORMA[x?.forma as FormaPagamento] ?? "pagamento").toLowerCase();
    const parcelas = Number(x?.parcelas ?? 1) > 1 ? ` em ${x?.parcelas}x` : "";
    const valor = `${reais(x?.valor_centavos)} no ${forma}${parcelas}`;
    const cm = comandaDe(x?.comanda_id);
    if (r.acao === "insert") {
      // Lançado em outro dia (decisão da dona, 04/12/2026): fica anotado no histórico.
      const dia = typeof x?.data_lancamento === "string" ? x.data_lancamento : null;
      const registrado = typeof x?.criado_em === "string" ? new Date(x.criado_em).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) : null;
      const outroDia = dia && registrado && dia !== registrado ? ` (lançado em ${dia.split("-").reverse().join("/")})` : "";
      return `Pagamento de ${valor} na ${cm}${outroDia}`;
    }
    if (!a.removido_em && d.removido_em) return `Pagamento de ${valor} excluído da ${cm}. Motivo: ${d.motivo_remocao ?? ""}`;
    if (a.comanda_id && d.comanda_id && a.comanda_id !== d.comanda_id) return `Pagamento de ${valor} passou para outra ${cm} (comandas juntadas)`;
    return `Pagamento de ${valor} alterado na ${cm}`;
  }
  return null;
}
