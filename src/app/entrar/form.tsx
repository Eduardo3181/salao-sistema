"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { entrar } from "@/app/acoes";
import { Botao, Campo, Mensagem } from "@/components/ui";

export default function FormEntrar() {
  const erroLink = useSearchParams().get("erro");
  const linkInvalido = erroLink === "link";
  const linkSenhaInvalido = erroLink === "link-senha";
  const [estado, acao, carregando] = useActionState(entrar, undefined);

  return (
    <form action={acao} className="space-y-4">
      {linkInvalido && !estado && (
        <Mensagem tipo="aviso">
          Este link já foi usado. Se você acabou de confirmar o e-mail, sua conta provavelmente já está ativa: é só entrar
          com seu e-mail e senha.
        </Mensagem>
      )}
      {linkSenhaInvalido && !estado && (
        <Mensagem tipo="erro">
          Este link para criar uma senha nova expirou ou já foi usado. Peça outro em &ldquo;Esqueci minha senha&rdquo;, logo abaixo.
        </Mensagem>
      )}
      {estado?.erro && <Mensagem tipo="erro">{estado.erro}</Mensagem>}
      <Campo rotulo="E-mail" name="email" type="email" autoComplete="email" required defaultValue={estado?.email} />
      <Campo rotulo="Senha" name="senha" type="password" autoComplete="current-password" required />
      <p className="-mt-2 text-right text-sm">
        <Link href="/esqueci-senha" className="font-medium text-rose-700 hover:underline">Esqueci minha senha</Link>
      </p>
      <Botao type="submit" carregando={carregando}>Entrar</Botao>
      <p className="text-center text-sm text-stone-600">
        Ainda não tem conta?{" "}
        <Link href="/criar-conta" className="font-semibold text-rose-700 hover:underline">Criar conta</Link>
      </p>
    </form>
  );
}
