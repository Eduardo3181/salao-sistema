"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Botao, Campo, Mensagem } from "@/components/ui";
import { pedirNovaSenha } from "./acoes";

export function FormEsqueci() {
  const [estado, acao, carregando] = useActionState(pedirNovaSenha, undefined);

  if (estado?.enviado) {
    return (
      <div className="space-y-4">
        <Mensagem tipo="aviso">
          Se existir uma conta com o e-mail {estado.enviado}, enviamos um link para criar uma senha nova. Abra o e-mail e clique
          no link em até 1 hora. Se não aparecer, olhe a caixa de spam.
        </Mensagem>
        <p className="text-center text-sm">
          <Link href="/entrar" className="font-semibold text-rose-700 hover:underline">Voltar para entrar</Link>
        </p>
      </div>
    );
  }

  return (
    <form action={acao} className="space-y-4">
      {estado?.erro && <Mensagem tipo="erro">{estado.erro}</Mensagem>}
      <Campo rotulo="E-mail da sua conta" name="email" type="email" autoComplete="email" required defaultValue={estado?.email} />
      <Botao type="submit" carregando={carregando}>Enviar link</Botao>
      <p className="text-center text-sm text-stone-600">
        Lembrou a senha?{" "}
        <Link href="/entrar" className="font-semibold text-rose-700 hover:underline">Entrar</Link>
      </p>
    </form>
  );
}
