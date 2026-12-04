import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { CartaoAcesso } from "@/components/ui";
import { buscarProdutos, sugestoes } from "@/lib/produtos";
import { exigirSalao } from "@/lib/sessao";
import FormProduto from "../form-produto";

export const metadata: Metadata = { title: "Editar produto | KBLO360" };

export default function PaginaEditarProduto({ params }: PageProps<"/produtos/[id]">) {
  return (
    <CartaoAcesso titulo="Editar produto">
      <Suspense fallback={<p className="text-sm text-slate-500">Carregando...</p>}>
        <Conteudo params={params} />
      </Suspense>
    </CartaoAcesso>
  );
}

async function Conteudo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) redirect("/produtos");
  const todos = await buscarProdutos(supabase, salao.salaoId, true);
  const produto = todos.find((p) => p.id === id);
  const { categorias, marcas } = sugestoes(todos);
  if (!produto) notFound();
  return <FormProduto produto={produto} categorias={categorias} marcas={marcas} />;
}
