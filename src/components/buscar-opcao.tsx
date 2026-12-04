"use client";

import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";

export type OpcaoBusca = {
  id: string;
  nome: string;
  detalhe?: string; // ex.: categoria (também entra na busca)
  extra?: string; // ex.: "45min · R$ 80,00" (só aparece)
};

/** "Escovação" -> "escovacao" (busca sem acento e sem maiúsculas). */
export const simplificar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Opções que combinam com o que foi digitado: todas as palavras precisam aparecer no nome ou no detalhe. */
export function filtrarOpcoes<T extends OpcaoBusca>(opcoes: T[], busca: string): T[] {
  const partes = simplificar(busca).split(/\s+/).filter(Boolean);
  if (partes.length === 0) return opcoes;
  return opcoes.filter((o) => {
    const texto = simplificar(`${o.nome} ${o.detalhe ?? ""}`);
    return partes.every((p) => texto.includes(p));
  });
}

/**
 * Busca com lupa (serviços na marcação e na comanda, produtos na comanda):
 * digita parte do nome e aparecem só os que combinam; setas ↑ ↓ e Enter também funcionam.
 * Depois de escolher, mostra a opção e o botão "Trocar".
 */
export function BuscarOpcao({
  opcoes,
  escolhidoId,
  aoEscolher,
  placeholder = "Digite o nome",
  rotulo,
  focarAoAbrir = false,
  vazio = "Nada com esse nome.",
  classeCampo,
}: {
  opcoes: OpcaoBusca[];
  escolhidoId: string;
  aoEscolher: (id: string | null) => void;
  placeholder?: string;
  rotulo: string;
  focarAoAbrir?: boolean;
  vazio?: string;
  classeCampo: string;
}) {
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState(false);
  const [destaque, setDestaque] = useState(0);
  const idLista = useId();
  const escolhido = opcoes.find((o) => o.id === escolhidoId) ?? null;
  const encontrados = useMemo(() => filtrarOpcoes(opcoes, busca), [opcoes, busca]);

  function escolher(o: OpcaoBusca) {
    aoEscolher(o.id);
    setBusca("");
    setAberto(false);
  }

  if (escolhido) {
    return (
      <div className="mt-1 flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2.5 ring-1 ring-slate-300">
        <span className="min-w-0">
          <span className="block truncate text-base font-medium text-slate-900">{escolhido.nome}</span>
          {(escolhido.detalhe || escolhido.extra) && (
            <span className="block text-xs text-slate-500">{[escolhido.detalhe, escolhido.extra].filter(Boolean).join(" · ")}</span>
          )}
        </span>
        <button type="button" onClick={() => aoEscolher(null)} className="shrink-0 text-sm font-semibold text-blue-600 hover:underline">
          Trocar
        </button>
      </div>
    );
  }

  const lista = encontrados.slice(0, 30);
  return (
    <div className="relative mt-1">
      <Search aria-hidden className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
      <input
        type="search"
        autoFocus={focarAoAbrir}
        value={busca}
        onChange={(e) => {
          setBusca(e.target.value);
          setAberto(true);
          setDestaque(0);
        }}
        onFocus={() => setAberto(true)}
        onBlur={() => setTimeout(() => setAberto(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setAberto(true);
            setDestaque((d) => Math.min(d + 1, lista.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setDestaque((d) => Math.max(d - 1, 0));
          } else if (e.key === "Enter" && lista[destaque]) {
            e.preventDefault();
            escolher(lista[destaque]);
          } else if (e.key === "Escape") {
            setAberto(false);
          }
        }}
        placeholder={placeholder}
        aria-label={rotulo}
        role="combobox"
        aria-controls={idLista}
        aria-expanded={aberto}
        aria-autocomplete="list"
        className={`${classeCampo} pl-9`}
      />
      {aberto && (
        <ul id={idLista} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200">
          {lista.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-slate-500">{vazio}</li>
          ) : (
            lista.map((o, k) => (
              <li key={o.id} role="option" aria-selected={k === destaque}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => escolher(o)}
                  onMouseEnter={() => setDestaque(k)}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left ${k === destaque ? "bg-blue-50" : ""}`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-base text-slate-900">{o.nome}</span>
                    {o.detalhe && <span className="block text-xs text-slate-500">{o.detalhe}</span>}
                  </span>
                  {o.extra && <span className="shrink-0 text-sm text-slate-600">{o.extra}</span>}
                </button>
              </li>
            ))
          )}
          {encontrados.length > lista.length && (
            <li className="px-3 py-2 text-xs text-slate-500">Mostrando 30 de {encontrados.length}. Digite mais letras para achar mais rápido.</li>
          )}
        </ul>
      )}
    </div>
  );
}
