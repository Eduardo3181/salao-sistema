"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { dataValida, diaDaSemana, hojeBrasilia, horaParaMinutos, horarioComFuso, minutosNoDia, minutosParaHora } from "@/lib/agenda";
import { buscarConfiguracao, podeEditarClientes } from "@/lib/clientes";
import { reaisParaCentavos } from "@/lib/dinheiro";
import { linkWhatsAppComTexto, textoMensagem, type TipoMensagem } from "@/lib/mensagem-whatsapp";
import { REPETICOES, type Repeticao } from "@/lib/recorrencia";
import { buscarQuemFaz, fazServico } from "@/lib/servicos";
import { exigirSalao } from "@/lib/sessao";
import { normalizarTelefone } from "@/lib/telefone-data";

export type ItemMarcacao = {
  servicoId: string;
  profissionalId: string;
  inicio: number;
  duracao: number;
  ignorarItemId?: string; // na remarcação: não contar o próprio horário como encaixe
};
type Resposta<T> = { ok: true; dados: T } | { ok: false; erro: string };

/** Busca clientes pelo nome (ou telefone, para quem pode ver telefone). A função do banco aplica as regras. */
export async function buscarClientesAgenda(busca: string): Promise<{ id: string; nome: string }[]> {
  const { supabase, salao } = await exigirSalao();
  const { data, error } = await supabase.rpc("clientes_do_salao", { p_salao_id: salao.salaoId, p_busca: busca.slice(0, 60) || null });
  if (error) console.error("buscarClientesAgenda falhou:", error.code);
  return ((data ?? []) as { id: string; nome: string }[]).slice(0, 20).map(({ id, nome }) => ({ id, nome }));
}

/** Cadastro rápido de cliente, sem sair da marcação. */
export async function cadastrarClienteRapido(nome: string, telefone: string): Promise<Resposta<{ id: string; nome: string }>> {
  const { supabase, salao } = await exigirSalao();
  const config = await buscarConfiguracao(supabase, salao.salaoId);
  if (!podeEditarClientes(salao.perfil, config.profissionaisEditamClientes))
    return { ok: false, erro: "Você não tem permissão para cadastrar clientes." };

  const n = nome.trim();
  if (n.length < 2 || n.length > 120) return { ok: false, erro: "Digite o nome da cliente (2 a 120 letras)." };
  const tel = normalizarTelefone(telefone);
  if (tel === null) return { ok: false, erro: "Telefone inválido. Use o DDD, por exemplo: (11) 98765-4321." };

  const { data, error } = await supabase
    .from("clientes")
    .insert({ salao_id: salao.salaoId, nome: n, telefone: tel || null })
    .select("id")
    .single();
  if (error || !data) {
    console.error("cadastrarClienteRapido falhou:", error?.code);
    return { ok: false, erro: "Não foi possível cadastrar. Tente de novo." };
  }
  revalidatePath("/clientes");
  return { ok: true, dados: { id: data.id as string, nome: n } };
}

/** Cadastro rápido de serviço (só o gestor, como no cadastro normal). */
export async function cadastrarServicoRapido(entrada: {
  nome: string;
  categoriaId: string;
  novaCategoria: string;
  duracao: number;
  preco: string;
}): Promise<Resposta<{ id: string; nome: string; duracao: number; precoCentavos: number; categoriaId: string; categoriaNome: string }>> {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) return { ok: false, erro: "Só o gestor cadastra serviços." };

  const nome = entrada.nome.trim();
  const preco = reaisParaCentavos(entrada.preco);
  if (nome.length < 2 || nome.length > 120) return { ok: false, erro: "Digite o nome do serviço." };
  if (!Number.isInteger(entrada.duracao) || entrada.duracao < 5 || entrada.duracao > 720)
    return { ok: false, erro: "A duração deve ser em minutos, entre 5 e 720." };
  if (preco === null) return { ok: false, erro: "Preço inválido. Exemplos: 80 ou 80,50." };

  let categoriaId = entrada.categoriaId;
  let categoriaNome = "";
  if (!categoriaId) {
    const nova = entrada.novaCategoria.trim();
    if (nova.length < 2) return { ok: false, erro: "Escolha ou digite a categoria." };
    const { data, error } = await supabase.from("categorias_servico").insert({ salao_id: salao.salaoId, nome: nova }).select("id").single();
    if (error || !data) return { ok: false, erro: error?.code === "23505" ? "Já existe uma categoria com esse nome." : "Não foi possível criar a categoria." };
    categoriaId = data.id as string;
    categoriaNome = nova;
  }

  const { data, error } = await supabase
    .from("servicos")
    .insert({ salao_id: salao.salaoId, categoria_id: categoriaId, nome, duracao_min: entrada.duracao, preco_centavos: preco })
    .select("id")
    .single();
  if (error || !data) return { ok: false, erro: error?.code === "23505" ? "Já existe um serviço com esse nome." : "Não foi possível cadastrar o serviço." };
  revalidatePath("/servicos");
  return { ok: true, dados: { id: data.id as string, nome, duracao: entrada.duracao, precoCentavos: preco, categoriaId, categoriaNome } };
}

/**
 * Avisos antes de marcar: encaixe, bloqueio, fora do expediente e horário no passado.
 * Nada aqui impede a marcação (as regras de verdade estão no banco); é só para a pessoa decidir.
 */
export async function avisosDaMarcacao(data: string, itens: ItemMarcacao[]): Promise<string[]> {
  const { supabase, salao } = await exigirSalao();
  if (!dataValida(data) || itens.length === 0) return [];

  const [{ data: colunas }, { data: horarios }] = await Promise.all([
    supabase.rpc("minhas_agendas", { p_salao_id: salao.salaoId }),
    supabase.from("horarios_funcionamento").select("profissional_id, dia_semana, abre, fecha").eq("salao_id", salao.salaoId),
  ]);
  const nomes = new Map(((colunas ?? []) as { id: string; nome: string }[]).map((c) => [c.id, c.nome]));
  const hs = (horarios ?? []) as { profissional_id: string | null; dia_semana: number; abre: string; fecha: string }[];
  const dia = diaDaSemana(data);
  const temProprio = new Set(hs.filter((h) => h.profissional_id).map((h) => h.profissional_id));

  const avisos: string[] = [];
  const agora = data === hojeBrasilia() ? minutosNoDia(new Date().toISOString(), data) : data < hojeBrasilia() ? 24 * 60 : -1;

  for (const it of itens) {
    const nome = nomes.get(it.profissionalId) ?? "O profissional";
    const fim = it.inicio + it.duracao;
    const faixa = `${minutosParaHora(it.inicio)}–${minutosParaHora(fim)}`;

    const { data: c } = await supabase.rpc("conflitos_agenda", {
      p_salao_id: salao.salaoId,
      p_profissional_id: it.profissionalId,
      p_inicio: horarioComFuso(data, it.inicio),
      p_fim: horarioComFuso(data, fim),
      p_ignorar_item: it.ignorarItemId ?? null,
    });
    const conflitos = c as { atendimentos: number; bloqueios: number } | null;
    if (conflitos?.atendimentos) {
      // Quem já está neste horário (a RLS só mostra o que a pessoa pode ver; se não puder, fica o aviso sem nome).
      let consulta = supabase
        .from("agendamento_itens")
        .select("inicio, fim, agendamentos!inner(situacao, clientes(nome))")
        .eq("salao_id", salao.salaoId)
        .eq("profissional_id", it.profissionalId)
        .lt("inicio", horarioComFuso(data, fim))
        .gt("fim", horarioComFuso(data, it.inicio))
        .not("agendamentos.situacao", "in", "(cancelado,faltou)")
        .order("inicio");
      if (it.ignorarItemId) consulta = consulta.neq("id", it.ignorarItemId);
      const { data: outros } = await consulta;
      const lista = ((outros ?? []) as unknown as { inicio: string; fim: string; agendamentos: { clientes: { nome: string } | null } | null }[])
        .map((o) => `${o.agendamentos?.clientes?.nome ?? "outra cliente"} (${minutosParaHora(minutosNoDia(o.inicio, data))}–${minutosParaHora(minutosNoDia(o.fim, data))})`);
      avisos.push(
        lista.length > 0
          ? `Já existe cliente neste horário: ${nome} já atende ${[...new Set(lista)].join(", ")}.`
          : `Já existe cliente neste horário: ${nome} já tem horário marcado entre ${faixa}.`,
      );
    }
    if (conflitos?.bloqueios) avisos.push(`${nome} tem um bloqueio (folga, almoço ou feriado) entre ${faixa}.`);

    const exp = temProprio.has(it.profissionalId)
      ? hs.find((h) => h.profissional_id === it.profissionalId && h.dia_semana === dia)
      : hs.find((h) => h.profissional_id === null && h.dia_semana === dia);
    if (!exp) avisos.push(`${nome} não trabalha neste dia.`);
    else if (it.inicio < horaParaMinutos(exp.abre) || fim > horaParaMinutos(exp.fecha))
      avisos.push(`${faixa} fica fora do expediente de ${nome} (${exp.abre.slice(0, 5)}–${exp.fecha.slice(0, 5)}).`);

    if (it.inicio < agora) avisos.push(`${faixa} é um horário que já passou.`);
  }
  return [...new Set(avisos)];
}

/** Recusa se algum serviço foi para quem não o faz (a tela já não oferece; aqui é a conferência final). */
async function quemNaoFaz(supabase: SupabaseClient, salaoId: string, itens: { servicoId: string; profissionalId: string }[]): Promise<string | null> {
  const quemFaz = await buscarQuemFaz(supabase, salaoId, [...new Set(itens.map((i) => i.servicoId))]);
  return itens.every((i) => fazServico(quemFaz, i.servicoId, i.profissionalId))
    ? null
    : "Este profissional não faz o serviço escolhido. Escolha outro, ou marque o serviço em Profissionais.";
}

/** Marca o horário pela porta do banco (que confere perfil, salão e horário no passado). */
export async function marcarHorario(clienteId: string, data: string, itens: ItemMarcacao[]): Promise<Resposta<{ data: string }>> {
  const { supabase, salao } = await exigirSalao();
  if (!dataValida(data)) return { ok: false, erro: "Data inválida." };
  if (!clienteId) return { ok: false, erro: "Escolha a cliente." };
  if (itens.length === 0) return { ok: false, erro: "Escolha pelo menos um serviço." };
  const recusa = await quemNaoFaz(supabase, salao.salaoId, itens);
  if (recusa) return { ok: false, erro: recusa };

  const { error } = await supabase.rpc("criar_agendamento", {
    p_salao_id: salao.salaoId,
    p_cliente_id: clienteId,
    p_itens: itens.map((i) => ({
      servico_id: i.servicoId,
      profissional_id: i.profissionalId,
      inicio: horarioComFuso(data, i.inicio),
      duracao_min: i.duracao,
    })),
  });
  if (error) {
    console.error("marcarHorario falhou:", error.code);
    // As mensagens das portas do banco já são em português e não têm dados pessoais.
    return { ok: false, erro: error.code === "42501" || error.code === "22023" ? error.message : "Não foi possível marcar. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: { data } };
}

// ---------------------------------------------------------------------------
// Repetir (pedido da dona, 08/12/2026): toda semana, a cada 15 dias ou todo mês (a cada 4 semanas).
// ---------------------------------------------------------------------------

/** Avisos de cada data da repetição (outra cliente, bloqueio, folga), para a pessoa decidir quais marcar. */
export async function avisosDaRepeticao(datas: string[], itens: ItemMarcacao[]): Promise<{ data: string; avisos: string[] }[]> {
  const lista = datas.filter(dataValida).slice(0, 27);
  return Promise.all(lista.map(async (d) => ({ data: d, avisos: await avisosDaMarcacao(d, itens) })));
}

/** Marca o primeiro dia e as datas escolhidas da repetição, todos ligados na mesma série. */
export async function marcarHorarioRecorrente(
  clienteId: string,
  data: string,
  itens: ItemMarcacao[],
  repeticao: Repeticao,
  datas: string[],
): Promise<Resposta<{ data: string; quantos: number }>> {
  const { supabase, salao } = await exigirSalao();
  if (!dataValida(data)) return { ok: false, erro: "Data inválida." };
  if (!clienteId) return { ok: false, erro: "Escolha a cliente." };
  if (itens.length === 0) return { ok: false, erro: "Escolha pelo menos um serviço." };
  if (!REPETICOES.some((r) => r.valor === repeticao)) return { ok: false, erro: "Escolha como repetir." };
  const recusa = await quemNaoFaz(supabase, salao.salaoId, itens);
  if (recusa) return { ok: false, erro: recusa };
  const escolhidas = [...new Set([data, ...datas.filter(dataValida)])].sort();

  const { data: r, error } = await supabase.rpc("criar_agendamentos_recorrentes", {
    p_salao_id: salao.salaoId,
    p_cliente_id: clienteId,
    p_itens: itens.map((i) => ({
      servico_id: i.servicoId,
      profissional_id: i.profissionalId,
      inicio: horarioComFuso(data, i.inicio),
      duracao_min: i.duracao,
    })),
    p_repeticao: repeticao,
    p_datas: escolhidas,
  });
  if (error) {
    console.error("marcarHorarioRecorrente falhou:", error.code);
    return { ok: false, erro: error.code === "42501" || error.code === "22023" ? error.message : "Não foi possível marcar. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: { data, quantos: ((r as { agendamentos: string[] }).agendamentos ?? []).length } };
}

/** Exclui este horário e os próximos da mesma repetição. */
export async function excluirSerieAPartir(agendamentoId: string, motivo: MotivoCancelamento | null): Promise<Resposta<{ quantos: number }>> {
  const { supabase } = await exigirSalao();
  if (motivo !== null && !MOTIVOS.includes(motivo)) return { ok: false, erro: "Motivo inválido." };
  const { data, error } = await supabase.rpc("excluir_serie_a_partir", { p_agendamento_id: agendamentoId, p_motivo: motivo });
  if (error) {
    console.error("excluirSerieAPartir falhou:", error.code);
    return { ok: false, erro: error.code === "42501" || error.code === "22023" ? error.message : "Não foi possível excluir. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: { quantos: Number(data ?? 0) } };
}

const SITUACOES = ["agendado", "confirmado", "chegou", "concluido", "faltou", "cancelado"] as const;
const MOTIVOS = ["cliente_desmarcou", "salao_desmarcou", "outro"] as const;
export type Situacao = (typeof SITUACOES)[number];
export type MotivoCancelamento = (typeof MOTIVOS)[number];

/** Muda a situação (inclui cancelar). A porta do banco confere quem pode e o motivo obrigatório. */
export async function mudarSituacao(
  agendamentoId: string,
  situacao: Situacao,
  motivo: MotivoCancelamento | null,
): Promise<Resposta<null>> {
  const { supabase } = await exigirSalao();
  if (!SITUACOES.includes(situacao)) return { ok: false, erro: "Situação inválida." };
  if (motivo !== null && !MOTIVOS.includes(motivo)) return { ok: false, erro: "Motivo inválido." };

  const { error } = await supabase.rpc("mudar_situacao_agendamento", {
    p_agendamento_id: agendamentoId,
    p_situacao: situacao,
    p_motivo: motivo,
  });
  if (error) {
    console.error("mudarSituacao falhou:", error.code);
    return { ok: false, erro: error.code === "42501" || error.code === "22023" ? error.message : "Não foi possível alterar. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: null };
}

/** Remarca um serviço (dia, hora, duração e, para dono/recepção, a profissional). */
export async function remarcar(
  itemId: string,
  data: string,
  inicio: number,
  duracao: number,
  profissionalId: string,
): Promise<Resposta<null>> {
  const { supabase, salao } = await exigirSalao();
  if (!dataValida(data)) return { ok: false, erro: "Data inválida." };
  if (!Number.isInteger(inicio) || inicio < 0 || inicio >= 24 * 60) return { ok: false, erro: "Horário inválido." };
  if (!Number.isInteger(duracao) || duracao < 5 || duracao > 720) return { ok: false, erro: "Duração inválida." };

  // Trocar de profissional só para quem faz o serviço (mudar só o dia ou a hora continua livre).
  const { data: atual } = await supabase.from("agendamento_itens").select("servico_id, profissional_id").eq("id", itemId).maybeSingle();
  if (atual && atual.profissional_id !== profissionalId) {
    const recusa = await quemNaoFaz(supabase, salao.salaoId, [{ servicoId: atual.servico_id, profissionalId }]);
    if (recusa) return { ok: false, erro: recusa };
  }

  const { error } = await supabase.rpc("remarcar_item", {
    p_item_id: itemId,
    p_inicio: horarioComFuso(data, inicio),
    p_profissional_id: profissionalId,
    p_duracao_min: duracao,
  });
  if (error) {
    console.error("remarcar falhou:", error.code);
    return { ok: false, erro: error.code === "42501" || error.code === "22023" ? error.message : "Não foi possível remarcar. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: null };
}

/** Retira só um serviço do horário; os outros continuam marcados (pedido da dona, 29/12/2026). */
export async function retirarServico(itemId: string): Promise<Resposta<null>> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("retirar_servico_do_horario", { p_item_id: itemId });
  if (error) {
    console.error("retirarServico falhou:", error.code);
    return { ok: false, erro: error.code === "42501" || error.code === "22023" ? error.message : "Não foi possível retirar. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: null };
}

/** O salão aceita o pedido que a cliente fez pelo link e estava aguardando confirmação. */
export async function aceitarPedidoOnline(agendamentoId: string): Promise<Resposta<null>> {
  const { supabase } = await exigirSalao();
  const { error } = await supabase.rpc("aceitar_pedido_online", { p_agendamento_id: agendamentoId });
  if (error) {
    console.error("aceitarPedidoOnline falhou:", error.code);
    return { ok: false, erro: error.code === "42501" ? error.message : "Não foi possível aceitar. Tente de novo." };
  }
  revalidatePath("/agenda");
  return { ok: true, dados: null };
}

/**
 * Mensagem pronta para o WhatsApp do salão (item 8; manual e grátis). Gestor e recepção.
 * O banco confere quem pede e devolve os dados e o link pessoal da cliente (o mesmo de sempre).
 */
export async function prepararMensagem(agendamentoId: string, tipo: TipoMensagem): Promise<Resposta<{ url: string }>> {
  if (typeof agendamentoId !== "string" || !/^[0-9a-f-]{36}$/i.test(agendamentoId) || (tipo !== "confirmacao" && tipo !== "lembrete"))
    return { ok: false, erro: "Pedido inválido." };
  const { supabase } = await exigirSalao();
  const { data, error } = await supabase.rpc("mensagem_do_agendamento", { p_agendamento_id: agendamentoId });
  if (error) {
    console.error("prepararMensagem falhou:", error.code);
    return { ok: false, erro: error.code === "42501" ? error.message : "Não foi possível montar a mensagem. Tente de novo." };
  }
  const m = data as {
    salao: string;
    cliente: string | null;
    telefone: string | null;
    cancelamento_min_h: number;
    token: string | null;
    itens: { servico: string; profissional: string; inicio: string }[];
  };
  const origem = (await headers()).get("origin") ?? "";
  const texto = textoMensagem(
    tipo,
    {
      salao: m.salao,
      cliente: m.cliente ?? "",
      itens: m.itens,
      cancelamentoH: m.cancelamento_min_h,
      linkPessoal: m.token && origem ? `${origem}/meu-horario/${m.token}` : null,
    },
    hojeBrasilia(),
  );
  const url = linkWhatsAppComTexto(m.telefone, texto);
  if (!url) return { ok: false, erro: "O cadastro da cliente não tem celular com DDD." };
  return { ok: true, dados: { url } };
}
