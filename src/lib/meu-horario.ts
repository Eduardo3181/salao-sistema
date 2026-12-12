import "server-only";

import { TOKEN_LINK } from "@/lib/aparelho";
import { criarClienteAdmin } from "@/lib/supabase/admin";

export type MeuHorario = {
  situacao: "ok";
  salao: string;
  logo_path: string | null;
  slug: string | null;
  link_ativo: boolean;
  estado: "agendado" | "confirmado" | "chegou" | "concluido" | "faltou" | "cancelado";
  pendente: boolean;
  inicio: string;
  fim: string;
  cancelamento_min_h: number;
  limite: string;
  pode_alterar: boolean;
  mostrar_preco: boolean;
  total_centavos: number | null;
  itens: { servico_id: string; servico: string; profissional_id: string; profissional: string; inicio: string; fim: string }[];
};

/** Horário da cliente pelo código do link pessoal (só o servidor consulta; o banco confere validade). Nulo = link inválido ou vencido. */
export async function buscarMeuHorario(token: string): Promise<MeuHorario | null> {
  if (!TOKEN_LINK.test(token)) return null;
  const { data, error } = await criarClienteAdmin().rpc("link_meu_horario", { p_token: token });
  if (error) {
    console.error("link_meu_horario falhou:", error.code);
    throw new Error("Não foi possível abrir o seu horário. Tente de novo.");
  }
  const r = data as MeuHorario | { situacao: "invalido" };
  return r.situacao === "ok" ? r : null;
}
