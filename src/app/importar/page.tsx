import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import type { TipoImportacao } from "@/lib/importacao";
import { exigirSalao } from "@/lib/sessao";
import { hojeEmBrasilia } from "@/lib/telefone-data";
import Importador from "./importador";

export const metadata: Metadata = { title: "Importar planilha | KBLO360" };

const TIPOS: TipoImportacao[] = ["clientes", "servicos", "produtos", "historico"];

export default function PaginaImportar({ searchParams }: PageProps<"/importar">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Importar searchParams={searchParams} />
    </Suspense>
  );
}

async function Importar({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { salao, ehDono } = await exigirSalao();
  if (!ehDono) redirect("/painel");
  // Quem chega pelo link de Clientes, Serviços ou Produtos já encontra o tipo certo marcado.
  const tipo = TIPOS.find((t) => t === sp.tipo) ?? "clientes";

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/configuracoes" />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-6">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Importar planilha</h1>
          <p className="mt-1 text-sm text-slate-500">Traga clientes, serviços, produtos ou o histórico de atendimentos de outro sistema ou de uma planilha do Excel.</p>
        </div>
        <Importador key={tipo} hoje={hojeEmBrasilia()} tipoInicial={tipo} />
      </main>
    </div>
  );
}
