"use client";

import { useState } from "react";
import { converterDuracao } from "@/lib/importacao";

/**
 * Duração digitada à mão (marcar e remarcar horário): aceita 120, "2h", "1h30" ou "01:30".
 * Enquanto a pessoa digita, o texto fica como está (ex.: "1" a caminho de "120"); vale assim que forma um tempo de 5 min a 12 h.
 * Ao sair do campo com um valor inválido, volta para a duração em uso.
 * Use `key` para recomeçar o texto quando a duração mudar por fora (ex.: trocou o serviço).
 */
export function CampoDuracao({ valor, aoMudar, className = "" }: { valor: number; aoMudar: (minutos: number) => void; className?: string }) {
  const [texto, setTexto] = useState(String(valor));
  const [invalido, setInvalido] = useState(false);
  return (
    <>
      <input
        inputMode="numeric"
        value={texto}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setTexto(e.target.value);
          const m = converterDuracao(e.target.value);
          setInvalido(m === null);
          if (m !== null) aoMudar(m);
        }}
        onBlur={() => {
          setTexto(String(valor));
          setInvalido(false);
        }}
        aria-invalid={invalido}
        className={`${className} ${invalido ? "border-amber-500" : ""}`}
      />
      {invalido && <span className="mt-1 block text-xs text-amber-800">Use minutos (ex.: 120) ou horas (ex.: 2h, 1h30).</span>}
    </>
  );
}
