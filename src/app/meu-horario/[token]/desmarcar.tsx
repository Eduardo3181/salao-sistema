"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { desmarcarHorario } from "./acoes";

/** Botão de desmarcar com confirmação (a cliente não desmarca por engano). */
export default function Desmarcar({ token }: { token: string }) {
  const router = useRouter();
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState("");
  const [enviando, enviar] = useTransition();

  if (!confirmando)
    return (
      <button
        type="button"
        onClick={() => setConfirmando(true)}
        className="w-full rounded-xl bg-white px-5 py-3.5 text-base font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-50"
      >
        Desmarcar
      </button>
    );

  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-3 ring-1 ring-red-200">
      <p className="text-sm font-medium text-red-900">Desmarcar este horário? O horário fica livre para outras pessoas.</p>
      {erro && (
        <p role="alert" className="text-sm text-red-800">
          {erro}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={enviando}
          onClick={() =>
            enviar(async () => {
              setErro("");
              const r = await desmarcarHorario(token);
              if (r.ok) router.refresh();
              else setErro(r.erro);
            })
          }
          className="flex-1 rounded-xl bg-red-600 px-4 py-3 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
        >
          {enviando ? "Desmarcando..." : "Sim, desmarcar"}
        </button>
        <button
          type="button"
          disabled={enviando}
          onClick={() => setConfirmando(false)}
          className="flex-1 rounded-xl bg-white px-4 py-3 font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
        >
          Não, manter
        </button>
      </div>
    </div>
  );
}
