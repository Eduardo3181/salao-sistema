import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CartaoAcesso } from "@/components/ui";
import { entrouPeloLink } from "@/lib/recuperacao";
import { usuarioLogado } from "@/lib/supabase/server";
import { FormNovaSenha } from "./form";

export const metadata: Metadata = { title: "Criar nova senha | Sistema do Salão" };

export default function PaginaNovaSenha() {
  return (
    <CartaoAcesso titulo="Crie uma senha nova" subtitulo="Escolha a sua nova senha. Depois, os outros aparelhos conectados vão pedir para entrar de novo.">
      <Suspense fallback={<p className="text-sm text-stone-500">Carregando...</p>}>
        <Conteudo />
      </Suspense>
    </CartaoAcesso>
  );
}

async function Conteudo() {
  const { supabase, userId } = await usuarioLogado();
  if (!userId) redirect("/entrar?erro=link");
  // Quem não veio pelo link troca a senha em "Minha senha" (que pede a senha atual).
  if (!(await entrouPeloLink(supabase))) redirect("/minha-senha");
  return <FormNovaSenha />;
}
