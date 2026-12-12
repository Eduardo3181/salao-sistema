import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { CONFIG_LINK_PADRAO, sugerirSlug, type ConfigLink } from "@/lib/link-online";
import { exigirSalao } from "@/lib/sessao";
import FormLink from "./form-link";

export const metadata: Metadata = { title: "Link de agendamento | KBLO360" };

export default function PaginaLink() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Conteudo />
    </Suspense>
  );
}

async function Conteudo() {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) redirect("/painel");

  const { data } = await supabase.from("configuracao_online").select("*").eq("salao_id", salao.salaoId).maybeSingle();
  const salva = data as ConfigLink | null;
  const config: ConfigLink = salva ?? { ...CONFIG_LINK_PADRAO, slug: sugerirSlug(salao.nome) };
  const logoUrl = config.logo_path ? supabase.storage.from("logos").getPublicUrl(config.logo_path).data.publicUrl : null;

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const inicioEndereco = `${protocolo}://${host}/agendar/`;

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/configuracoes" />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-6">
        <Link href="/configuracoes" className="text-sm font-medium text-slate-600 hover:underline">
          ‹ Voltar para Configurações
        </Link>
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Link de agendamento</h1>
          <p className="text-sm text-slate-500">
            O endereço que você manda para as clientes marcarem sozinhas. Quais serviços e profissionais aparecem você escolhe em Quem atende.
          </p>
        </div>
        <FormLink config={config} primeiraVez={!salva} logoUrl={logoUrl} inicioEndereco={inicioEndereco} />
      </main>
    </div>
  );
}
