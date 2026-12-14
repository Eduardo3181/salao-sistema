"use server";

import { revalidatePath } from "next/cache";
import { LOGO_MAX_BYTES, PASSOS_GRADE, SLUG_VALIDO, TIPOS_LOGO } from "@/lib/link-online";
import { exigirSalao } from "@/lib/sessao";

export type EstadoLink = { erro?: string; ok?: string } | undefined;

function inteiro(form: FormData, campo: string, min: number, max: number): number | null {
  const t = String(form.get(campo) ?? "").trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/** Salva o link de agendamento (só o gestor). A logomarca vai para o Storage, na pasta do salão. */
export async function salvarLink(_: EstadoLink, form: FormData): Promise<EstadoLink> {
  const ctx = await exigirSalao();
  if (!ctx.ehDono) return { erro: "Só o gestor altera o link de agendamento." };
  const salaoId = ctx.salao.salaoId;

  const slug = String(form.get("slug") ?? "").trim().toLowerCase();
  if (!SLUG_VALIDO.test(slug) || slug.length < 3 || slug.length > 60)
    return { erro: "Endereço inválido. Use de 3 a 60 letras minúsculas, números e hífen (ex.: salao-da-maria)." };
  const passo = Number(form.get("passo_grade_min"));
  if (!PASSOS_GRADE.some((p) => p.valor === passo)) return { erro: "Escolha de quanto em quanto tempo mostrar os horários." };
  const antecedencia = inteiro(form, "antecedencia_min_h", 0, 168);
  if (antecedencia === null) return { erro: "Antecedência mínima: de 0 a 168 horas." };
  const janela = inteiro(form, "janela_max_dias", 1, 365);
  if (janela === null) return { erro: "Até quantos dias à frente: de 1 a 365 dias." };
  const cancelamento = inteiro(form, "cancelamento_min_h", 0, 168);
  if (cancelamento === null) return { erro: "Prazo para a cliente desmarcar: de 0 a 168 horas." };

  const pedidoEntra = form.get("pedido_entra");
  if (pedidoEntra !== "agendado" && pedidoEntra !== "aguardando") return { erro: "Escolha como o pedido entra na agenda." };

  const { data: atual } = await ctx.supabase.from("configuracao_online").select("logo_path").eq("salao_id", salaoId).maybeSingle();
  const logoAntiga = (atual?.logo_path as string | null | undefined) ?? null;

  // Logomarca: arquivo novo, tirar, ou deixar como está.
  const arquivo = form.get("logo");
  let logoPath: string | undefined;
  if (arquivo instanceof File && arquivo.size > 0) {
    const ext = TIPOS_LOGO[arquivo.type];
    if (!ext) return { erro: "A logomarca precisa ser uma imagem PNG, JPG ou WEBP." };
    if (arquivo.size > LOGO_MAX_BYTES) return { erro: "A logomarca pode ter no máximo 1 MB." };
    logoPath = `${salaoId}/logo-${Date.now()}.${ext}`;
    const { error } = await ctx.supabase.storage.from("logos").upload(logoPath, arquivo, { contentType: arquivo.type, upsert: false });
    if (error) {
      console.error("salvarLink (logomarca) falhou:", error.name);
      return { erro: "Não foi possível enviar a logomarca. Tente de novo." };
    }
  } else if (form.get("tirar_logo") === "on") {
    logoPath = "";
  }

  const { error } = await ctx.supabase.rpc("salvar_configuracao_online", {
    p_salao_id: salaoId,
    p_config: {
      slug,
      ativo: form.get("ativo") === "on",
      passo_grade_min: passo,
      mostrar_preco: form.get("mostrar_preco") === "on",
      agrupar_categoria: form.get("agrupar_categoria") === "on",
      antecedencia_min_h: antecedencia,
      janela_max_dias: janela,
      cancelamento_min_h: cancelamento,
      pedido_entra: pedidoEntra,
      ...(logoPath !== undefined ? { logo_path: logoPath } : {}),
    },
  });
  if (error) {
    // Arquivo enviado mas a configuração não gravou: não deixa sobra no Storage.
    if (logoPath) await ctx.supabase.storage.from("logos").remove([logoPath]);
    console.error("salvarLink falhou:", error.code);
    const conhecido = error.code === "23505" || error.code === "22023" || error.code === "42501";
    return { erro: conhecido ? error.message : "Não foi possível salvar. Tente de novo." };
  }

  // A logomarca anterior não é mais usada.
  if (logoPath !== undefined && logoAntiga && logoAntiga !== logoPath) await ctx.supabase.storage.from("logos").remove([logoAntiga]);

  revalidatePath("/configuracoes/link");
  revalidatePath("/configuracoes");
  return { ok: "Salvo." };
}
