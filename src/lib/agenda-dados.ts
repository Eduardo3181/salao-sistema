import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { enderecosDasFotos } from "@/lib/fotos";
import { diaDaSemana, horaParaMinutos, inicioDoDia, minutosNoDia, somarDias } from "@/lib/agenda";

export type Coluna = { id: string; nome: string; expediente: { abre: number; fecha: number } | null; foto: string | null };
export type ItemAgenda = {
  id: string;
  agendamentoId: string;
  profissionalId: string;
  inicio: number; // minutos no dia (Brasília)
  fim: number;
  inicioIso: string;
  fimIso: string;
  situacao: string;
  online: boolean; // a cliente marcou pelo link
  pendente: boolean; // pedido do link aguardando o salão aceitar
  comandaFechada: boolean; // a comanda deste horário já foi fechada (pinta de azul na agenda)
  servico: string;
  cliente: string | null; // nulo quando a pessoa não pode ver clientes (assistente)
  clienteId: string;
  precoCentavos: number;
};
export type BloqueioAgenda = { id: string; profissionalId: string | null; inicio: number; fim: number; motivo: string | null };

/**
 * Tudo o que a tela da agenda precisa para um dia. A RLS do banco já filtra:
 * cada pessoa só recebe as colunas, horários e bloqueios que pode ver.
 */
export async function buscarAgendaDoDia(supabase: SupabaseClient, salaoId: string, data: string) {
  const de = inicioDoDia(data);
  const ate = inicioDoDia(somarDias(data, 1));
  const dia = diaDaSemana(data);

  const [colunasR, horariosR, itensR, bloqueiosR] = await Promise.all([
    supabase.rpc("minhas_agendas", { p_salao_id: salaoId }),
    supabase.from("horarios_funcionamento").select("profissional_id, dia_semana, abre, fecha").eq("salao_id", salaoId),
    supabase
      .from("agendamento_itens")
      .select("id, agendamento_id, profissional_id, inicio, fim, preco_centavos, servicos(nome), agendamentos(situacao, origem, pedido_pendente, cliente_id, clientes(nome))")
      .eq("salao_id", salaoId)
      .lt("inicio", ate)
      .gt("fim", de)
      .order("inicio"),
    supabase.from("bloqueios").select("id, profissional_id, inicio, fim, motivo").eq("salao_id", salaoId).lt("inicio", ate).gt("fim", de),
  ]);

  // Expediente de cada coluna: horário próprio da profissional; se ela não tem nenhum, o do salão.
  const horarios = (horariosR.data ?? []) as { profissional_id: string | null; dia_semana: number; abre: string; fecha: string }[];
  const doSalao = horarios.find((h) => h.profissional_id === null && h.dia_semana === dia);
  const temProprio = new Set(horarios.filter((h) => h.profissional_id).map((h) => h.profissional_id));
  const expedienteDe = (profId: string) => {
    const h = temProprio.has(profId)
      ? horarios.find((x) => x.profissional_id === profId && x.dia_semana === dia)
      : doSalao;
    return h ? { abre: horaParaMinutos(h.abre), fecha: horaParaMinutos(h.fecha) } : null;
  };

  // Fotos dos profissionais (pedido da dona, 13/12/2026): endereços temporários do local privado do Storage.
  const listaColunas = (colunasR.data ?? []) as { id: string; nome: string }[];
  const fotosR = listaColunas.length
    ? await supabase.from("profissionais").select("id, foto_path").in("id", listaColunas.map((c) => c.id)).not("foto_path", "is", null)
    : { data: [] };
  const fotos = await enderecosDasFotos(supabase, (fotosR.data ?? []) as { id: string; foto_path: string | null }[]);
  const colunas: Coluna[] = listaColunas.map((c) => ({
    ...c,
    expediente: expedienteDe(c.id),
    foto: fotos.get(c.id) ?? null,
  }));

  type Linha = {
    id: string;
    agendamento_id: string;
    profissional_id: string;
    inicio: string;
    fim: string;
    preco_centavos: number;
    servicos: { nome: string } | null;
    agendamentos: { situacao: string; origem: string; pedido_pendente: boolean; cliente_id: string; clientes: { nome: string } | null } | null;
  };
  const itens: ItemAgenda[] = ((itensR.data ?? []) as unknown as Linha[])
    .filter((i) => i.agendamentos && i.agendamentos.situacao !== "cancelado") // cancelado libera o horário
    .map((i) => ({
      id: i.id,
      agendamentoId: i.agendamento_id,
      profissionalId: i.profissional_id,
      inicio: Math.max(0, minutosNoDia(i.inicio, data)),
      fim: Math.min(24 * 60, minutosNoDia(i.fim, data)),
      inicioIso: i.inicio,
      fimIso: i.fim,
      situacao: i.agendamentos!.situacao,
      online: i.agendamentos!.origem === "online",
      pendente: i.agendamentos!.pedido_pendente,
      servico: i.servicos?.nome ?? "Serviço",
      cliente: i.agendamentos!.clientes?.nome ?? null,
      clienteId: i.agendamentos!.cliente_id,
      precoCentavos: Number(i.preco_centavos),
      comandaFechada: false,
    }));

  // Comanda fechada: vale para o horário inteiro (todos os serviços daquele agendamento), achado pela comanda
  // aberta a partir dele ou por qualquer item que veio dele, mesmo que o serviço tenha sido trocado ou excluído
  // na comanda (pedido da dona, 07/12/2026). Vale também para comandas juntadas.
  if (itens.length > 0) {
    const agIds = [...new Set(itens.map((i) => i.agendamentoId))];
    const [{ data: porItem }, { data: porAgendamento }] = await Promise.all([
      supabase
        .from("comanda_itens")
        .select("agendamento_item_id, comandas!inner(situacao)")
        .in("agendamento_item_id", itens.map((i) => i.id))
        .eq("comandas.situacao", "fechada"),
      supabase.from("comandas").select("agendamento_id").in("agendamento_id", agIds).eq("situacao", "fechada"),
    ]);
    const agDoItem = new Map(itens.map((i) => [i.id, i.agendamentoId]));
    const fechados = new Set<string>([
      ...((porItem ?? []) as { agendamento_item_id: string }[]).map((l) => agDoItem.get(l.agendamento_item_id) ?? ""),
      ...((porAgendamento ?? []) as { agendamento_id: string }[]).map((c) => c.agendamento_id),
    ]);
    for (const i of itens) i.comandaFechada = fechados.has(i.agendamentoId);
  }

  const bloqueios: BloqueioAgenda[] = (
    (bloqueiosR.data ?? []) as { id: string; profissional_id: string | null; inicio: string; fim: string; motivo: string | null }[]
  ).map((b) => ({
    id: b.id,
    profissionalId: b.profissional_id,
    inicio: Math.max(0, minutosNoDia(b.inicio, data)),
    fim: Math.min(24 * 60, minutosNoDia(b.fim, data)),
    motivo: b.motivo,
  }));

  return { colunas, itens, bloqueios, salaoFechado: !doSalao };
}
