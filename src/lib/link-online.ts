/**
 * Link público de agendamento (docs/agendamento-online.md, seção 5). Funções puras, sem banco.
 */

export type ConfigLink = {
  slug: string;
  ativo: boolean;
  logo_path: string | null;
  passo_grade_min: number;
  mostrar_preco: boolean;
  agrupar_categoria: boolean;
  antecedencia_min_h: number;
  janela_max_dias: number;
  cancelamento_min_h: number;
  /** Como o pedido do link entra na agenda: direto ou aguardando o salão aceitar. */
  pedido_entra: "agendado" | "aguardando";
};

/** Padrões do banco (a configuração só é criada quando o gestor salva pela primeira vez). */
export const CONFIG_LINK_PADRAO: Omit<ConfigLink, "slug"> = {
  ativo: false,
  logo_path: null,
  passo_grade_min: 30,
  mostrar_preco: true,
  agrupar_categoria: true,
  antecedencia_min_h: 2,
  janela_max_dias: 60,
  cancelamento_min_h: 24,
  pedido_entra: "agendado",
};

/** De quanto em quanto tempo aparecem os horários para a cliente. */
export const PASSOS_GRADE: { valor: number; rotulo: string }[] = [
  { valor: 10, rotulo: "10 minutos" },
  { valor: 15, rotulo: "15 minutos" },
  { valor: 20, rotulo: "20 minutos" },
  { valor: 30, rotulo: "30 minutos" },
  { valor: 40, rotulo: "40 minutos" },
  { valor: 45, rotulo: "45 minutos" },
  { valor: 50, rotulo: "50 minutos" },
  { valor: 60, rotulo: "1 hora" },
  { valor: 90, rotulo: "1h30" },
  { valor: 120, rotulo: "2 horas" },
  { valor: 150, rotulo: "2h30" },
  { valor: 180, rotulo: "3 horas" },
  { valor: 210, rotulo: "3h30" },
  { valor: 240, rotulo: "4 horas" },
];

export const SLUG_VALIDO = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** "Espaço da Maria!" -> "espaco-da-maria" (sugestão de endereço a partir do nome do salão). */
export function sugerirSlug(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

/** Arquivos aceitos para a logomarca (SVG fica de fora: pode carregar código). */
export const TIPOS_LOGO: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const LOGO_MAX_BYTES = 1024 * 1024;
