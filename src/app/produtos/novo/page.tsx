import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CartaoAcesso } from "@/components/ui";
import { buscarProdutos, sugestoes } from "@/lib/produtos";
import { exigirSalao } from "@/lib/sessao";
import FormProduto from "../form-produto";

export const metadata: Metadata = { title: "Novo produto | KBLO360" };

export default function PaginaNovoProduto() {
  return (
    <CartaoAcesso titulo="Novo produto">
      <Suspense fallback={<p className="text-sm text-slate-500">Carregando...</p>}>
        <Conteudo />
      </Suspense>
    </CartaoAcesso>
  );
}

async function Conteudo() {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (!ehDono) redirect("/produtos");
  const { categorias, marcas } = sugestoes(await buscarProdutos(supabase, salao.salaoId, false));
  return <FormProduto categorias={categorias} marcas={marcas} />;
}
