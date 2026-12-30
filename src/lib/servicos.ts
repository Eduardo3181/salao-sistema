import type { SupabaseClient } from "@supabase/supabase-js";

export type Categoria = { id: string; nome: string; ativo: boolean };
export type Servico = {
  id: string;
  categoria_id: string;
  nome: string;
  duracao_min: number;
  preco_centavos: number;
  ativo: boolean;
  /** Pausa no meio do serviço (produto agindo): começa depois de espera_apos_min e dura duracao_espera_min. */
  espera_apos_min?: number;
  duracao_espera_min?: number;
  /** Limpeza/preparo depois do serviço (ocupa a profissional; usado no agendamento online). */
  duracao_preparo_min?: number;
  /** Aparece no agendamento online (pedido da dona, 13/12/2026). */
  mostrar_no_link?: boolean;
};

/** Categorias e serviços do salão (a RLS garante que só vêm os do salão da pessoa). */
export async function buscarCatalogo(supabase: SupabaseClient, salaoId: string) {
  const [cat, serv] = await Promise.all([
    supabase.from("categorias_servico").select("id, nome, ativo").eq("salao_id", salaoId).order("nome"),
    supabase
      .from("servicos")
      .select("id, categoria_id, nome, duracao_min, preco_centavos, ativo, espera_apos_min, duracao_espera_min, duracao_preparo_min, mostrar_no_link")
      .eq("salao_id", salaoId)
      .order("nome"),
  ]);
  const categorias = (cat.data ?? []) as Categoria[];
  const servicos = ((serv.data ?? []) as Servico[]).map((s) => ({ ...s, preco_centavos: Number(s.preco_centavos) }));
  return { categorias, servicos };
}

/**
 * Duração e preço próprios de cada profissional (vazio = o do serviço).
 * Valem no agendamento online, na agenda da equipe e na comanda (decisão da dona, 12/12/2026).
 * Chave: "profissionalId:servicoId".
 */
export type PrecosProprios = Record<string, { duracao: number | null; preco: number | null }>;

export async function buscarPrecosProprios(supabase: SupabaseClient, salaoId: string): Promise<PrecosProprios> {
  const { data } = await supabase
    .from("profissional_servicos")
    .select("profissional_id, servico_id, duracao_min, preco_centavos")
    .eq("salao_id", salaoId)
    .or("duracao_min.not.is.null,preco_centavos.not.is.null");
  const mapa: PrecosProprios = {};
  for (const r of (data ?? []) as { profissional_id: string; servico_id: string; duracao_min: number | null; preco_centavos: number | null }[]) {
    mapa[`${r.profissional_id}:${r.servico_id}`] = {
      duracao: r.duracao_min,
      preco: r.preco_centavos === null ? null : Number(r.preco_centavos),
    };
  }
  return mapa;
}

export function precoDaProfissional(proprios: PrecosProprios, profissionalId: string | null | undefined, servicoId: string, padrao: number): number {
  if (!profissionalId) return padrao;
  return proprios[`${profissionalId}:${servicoId}`]?.preco ?? padrao;
}

export function duracaoDaProfissional(proprios: PrecosProprios, profissionalId: string | null | undefined, servicoId: string, padrao: number): number {
  if (!profissionalId) return padrao;
  return proprios[`${profissionalId}:${servicoId}`]?.duracao ?? padrao;
}

/**
 * Quem faz cada serviço, pela marcação em Profissionais → (nome) (a mesma do link de agendamento).
 * Chave: id do serviço; valor: ids dos profissionais ativos que fazem.
 */
export type QuemFaz = Record<string, string[]>;

export async function buscarQuemFaz(supabase: SupabaseClient, salaoId: string, servicoIds?: string[]): Promise<QuemFaz> {
  const PAGINA = 1000; // o banco devolve no máximo 1000 linhas por vez
  const mapa: QuemFaz = {};
  for (let de = 0; ; de += PAGINA) {
    let consulta = supabase
      .from("profissional_servicos")
      .select("profissional_id, servico_id, profissionais!inner(ativo)")
      .eq("salao_id", salaoId)
      .eq("profissionais.ativo", true);
    if (servicoIds) consulta = consulta.in("servico_id", servicoIds);
    const { data, error } = await consulta.order("servico_id").order("profissional_id").range(de, de + PAGINA - 1);
    if (error) throw new Error("buscarQuemFaz falhou: " + error.code);
    const linhas = (data ?? []) as unknown as { profissional_id: string; servico_id: string }[];
    for (const r of linhas) (mapa[r.servico_id] ??= []).push(r.profissional_id);
    if (linhas.length < PAGINA) return mapa;
  }
}

/** Serviço que ninguém marcou ainda (ex.: recém-cadastrado) fica liberado para todos. */
export function fazServico(quemFaz: QuemFaz, servicoId: string, profissionalId: string): boolean {
  const fazem = quemFaz[servicoId];
  return !fazem?.length || fazem.includes(profissionalId);
}

/**
 * Profissional ao escolher o serviço: mantém o atual se ele faz; senão, o único que faz.
 * Com mais de um possível, devolve "" para a pessoa escolher.
 */
export function profissionalParaServico(quemFaz: QuemFaz, servicoId: string, atual: string, profissionais: { id: string }[]): string {
  if (atual && fazServico(quemFaz, servicoId, atual)) return atual;
  const possiveis = profissionais.filter((p) => fazServico(quemFaz, servicoId, p.id));
  return possiveis.length === 1 ? possiveis[0].id : "";
}
