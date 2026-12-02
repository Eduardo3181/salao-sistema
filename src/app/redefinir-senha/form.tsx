"use client";

import { useActionState } from "react";
import { Botao, Campo, Mensagem } from "@/components/ui";
import { definirNovaSenha } from "./acoes";

export function FormNovaSenha() {
  const [estado, acao, carregando] = useActionState(definirNovaSenha, undefined);
  return (
    <form action={acao} className="space-y-4">
      {estado?.erro && <Mensagem tipo="erro">{estado.erro}</Mensagem>}
      <Campo rotulo="Nova senha (mínimo 8 caracteres)" name="senha" type="password" autoComplete="new-password" minLength={8} maxLength={72} required />
      <Campo rotulo="Repita a nova senha" name="confirmacao" type="password" autoComplete="new-password" minLength={8} maxLength={72} required />
      <Botao type="submit" carregando={carregando}>Salvar nova senha</Botao>
    </form>
  );
}
