import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Cabecalho } from "@/components/cabecalho";
import { formatarReais } from "@/lib/dinheiro";
import { buscarProdutos, type Produto } from "@/lib/produtos";
import { exigirSalao } from "@/lib/sessao";
import { alternarProduto } from "./acoes";

export const metadata: Metadata = { title: "Produtos | KBLO360" };

export default function PaginaProdutos() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Carregando...</p>}>
      <Produtos />
    </Suspense>
  );
}

const cartao = "rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200";
const botaoPequeno =
  "shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50";

async function Produtos() {
  const { supabase, salao, ehDono } = await exigirSalao();
  if (salao.perfil === "assistente") redirect("/painel");
  const todos = await buscarProdutos(supabase, salao.salaoId, ehDono);
  // Quem não é dono vê só o que está ativo.
  const produtos = ehDono ? todos : todos.filter((p) => p.ativo);

  return (
    <div className="flex flex-1 flex-col bg-slate-50 pb-20 md:pb-0 md:pl-56">
      <Cabecalho salao={salao} atual="/produtos" />

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h1 className="text-xl font-semibold text-slate-900">Produtos</h1>
            {ehDono && (
              <Link href="/importar?tipo=produtos" className="text-sm font-semibold text-blue-600 hover:underline">
                Importar planilha
              </Link>
            )}
          </div>
          {ehDono && (
            <Link href="/produtos/novo" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
              + Novo produto
            </Link>
          )}
        </div>

        {produtos.length === 0 ? (
          <section className={cartao}>
            <p className="text-slate-600">
              {ehDono
                ? "Nenhum produto ainda. Cadastre o que o salão vende (shampoo, esmalte, creme...) para lançar na comanda."
                : "Ainda não há produtos cadastrados."}
            </p>
          </section>
        ) : (
          porCategoria(produtos).map(([categoria, lista]) => (
          <section key={categoria} className={cartao}>
            <h2 className="mb-1 font-semibold text-slate-900">{categoria}</h2>
            <ul className="divide-y divide-slate-100">
              {lista.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className={`truncate text-sm font-medium ${p.ativo ? "text-slate-900" : "text-slate-400 line-through"}`}>{p.nome}</p>
                    <p className="text-xs text-slate-500">
                      {p.marca && `${p.marca} · `}
                      {formatarReais(p.preco_centavos)}
                      {ehDono && p.custo_centavos !== null && (
                        <>
                          {" · custo "}
                          {formatarReais(p.custo_centavos)}
                          {" · ganho "}
                          {formatarReais(p.preco_centavos - p.custo_centavos)}
                        </>
                      )}
                      {!p.ativo && " · desativado"}
                    </p>
                  </div>
                  {ehDono && (
                    <div className="flex shrink-0 gap-2">
                      <Link href={`/produtos/${p.id}`} className={botaoPequeno}>
                        Editar
                      </Link>
                      <form action={alternarProduto}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="ativo" value={p.ativo ? "false" : "true"} />
                        <button className={botaoPequeno}>{p.ativo ? "Desativar" : "Reativar"}</button>
                      </form>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
          ))
        )}
      </main>
    </div>
  );
}

/** Agrupa por categoria (em ordem alfabética); quem não tem categoria fica no fim, em "Sem categoria". */
function porCategoria(produtos: Produto[]): [string, Produto[]][] {
  const grupos = new Map<string, Produto[]>();
  for (const p of produtos) {
    const c = p.categoria?.trim() || "";
    grupos.set(c, [...(grupos.get(c) ?? []), p]);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "pt-BR")))
    .map(([c, lista]) => [c || "Sem categoria", lista]);
}
