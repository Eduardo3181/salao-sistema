"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

/**
 * Busca de clientes enquanto digita (pedido da dona, 17/12/2026): a partir da 2ª letra, a lista
 * se atualiza sozinha (espera a pessoa parar de digitar por um instante). O botão Buscar continua valendo.
 */
export default function BuscaClientes({ inicial, verInativas, veTelefone }: { inicial: string; verInativas: boolean; veTelefone: boolean }) {
  const router = useRouter();
  const [texto, setTexto] = useState(inicial);
  const [buscando, iniciar] = useTransition();
  const ultimo = useRef(inicial);

  const buscar = (valor: string) => {
    const q = valor.trim();
    if (q === ultimo.current) return;
    ultimo.current = q;
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (verInativas) p.set("inativas", "1");
    iniciar(() => router.replace(`/clientes${p.size ? `?${p}` : ""}`, { scroll: false }));
  };

  // Espera 300 ms depois da última tecla. Com 1 letra só, não busca (lista grande demais); apagar tudo volta à lista inteira.
  useEffect(() => {
    const q = texto.trim();
    if (q.length === 1) return;
    const t = setTimeout(() => buscar(q), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texto]);

  return (
    <form
      className="flex gap-2"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        buscar(texto);
      }}
    >
      <label className="relative flex-1">
        <span className="sr-only">Buscar por nome ou telefone</span>
        <input
          name="q"
          type="search"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          autoComplete="off"
          placeholder={veTelefone ? "Buscar por nome ou telefone" : "Buscar pelo nome"}
          className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
        />
        {buscando && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">buscando...</span>}
      </label>
      <button className="shrink-0 rounded-lg px-4 py-2.5 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">Buscar</button>
    </form>
  );
}
