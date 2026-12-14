"use client";

import { useState, useTransition } from "react";
import { excluirCategoria } from "./acoes";

/** Botão "Excluir" de categoria vazia, com confirmação (excluir não tem volta). */
export default function ExcluirCategoria({ id, nome, classe }: { id: string; nome: string; classe: string }) {
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, enviar] = useTransition();

  if (!confirmando)
    return (
      <button type="button" onClick={() => setConfirmando(true)} className={`${classe} text-red-700`}>
        Excluir
      </button>
    );
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <span className="text-xs text-slate-700">Excluir &quot;{nome}&quot;?</span>
      <button
        type="button"
        disabled={enviando}
        onClick={() =>
          enviar(async () => {
            setErro("");
            const r = await excluirCategoria(id);
            if (r.erro) setErro(r.erro);
          })
        }
        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
      >
        {enviando ? "Excluindo..." : "Sim, excluir"}
      </button>
      <button type="button" disabled={enviando} onClick={() => setConfirmando(false)} className={classe}>
        Não
      </button>
      {erro && (
        <span role="alert" className="w-full text-right text-xs text-red-700">
          {erro}
        </span>
      )}
    </span>
  );
}
