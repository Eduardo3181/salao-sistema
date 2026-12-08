"use client";

/**
 * Gráficos simples do painel do negócio (sem biblioteca externa).
 * Uma série por gráfico, uma cor; o valor aparece ao passar o dedo/mouse (ou tocar) e na tabela.
 */
import { useState } from "react";

export type Ponto = { rotulo: string; valor: number; texto: string; destaque?: boolean };

/** Colunas verticais (ex.: faturamento mês a mês). */
export function Colunas({ titulo, pontos, rotuloTabela }: { titulo: string; pontos: Ponto[]; rotuloTabela: string }) {
  const [ativo, setAtivo] = useState<number | null>(null);
  const max = Math.max(1, ...pontos.map((p) => p.valor));
  const altura = 160;
  const sel = ativo !== null ? pontos[ativo] : null;

  return (
    <figure className="space-y-2">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="font-semibold text-slate-900">{titulo}</span>
        <span className="text-sm text-slate-600" aria-live="polite">
          {sel ? (
            <>
              {sel.rotulo}: <strong className="text-slate-900">{sel.texto}</strong>
            </>
          ) : (
            "Toque numa barra para ver o valor"
          )}
        </span>
      </figcaption>
      <div className="relative" style={{ height: altura + 22 }}>
        {/* linhas de grade discretas: 0, metade e máximo */}
        {[0, 0.5, 1].map((f) => (
          <div key={f} className="absolute inset-x-0 border-t border-slate-100" style={{ bottom: 22 + f * altura }} />
        ))}
        <div className="absolute inset-x-0 bottom-0 flex items-end" style={{ height: altura + 22 }} onMouseLeave={() => setAtivo(null)}>
          {pontos.map((p, i) => {
            const h = p.valor > 0 ? Math.max(2, (p.valor / max) * altura) : 0;
            return (
              <button
                key={i}
                type="button"
                aria-label={`${p.rotulo}: ${p.texto}`}
                onMouseEnter={() => setAtivo(i)}
                onFocus={() => setAtivo(i)}
                onClick={() => setAtivo(i)}
                className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end outline-none"
              >
                <span
                  className={`w-full max-w-6 rounded-t-[4px] transition-colors ${
                    p.destaque ? "bg-blue-700" : "bg-blue-300"
                  } ${ativo === i ? "!bg-blue-900" : ""} group-focus-visible:ring-2 group-focus-visible:ring-blue-400`}
                  style={{ height: h }}
                />
                <span className={`mt-1 h-[18px] truncate text-[11px] ${p.destaque ? "font-semibold text-slate-900" : "text-slate-500"}`}>{p.rotulo}</span>
              </button>
            );
          })}
        </div>
      </div>
      <Tabela rotulo={rotuloTabela} pontos={pontos} />
    </figure>
  );
}

/** Barras horizontais (ex.: por profissional, por forma de pagamento). */
export function Barras({ titulo, pontos, rotuloTabela }: { titulo: string; pontos: Ponto[]; rotuloTabela: string }) {
  const max = Math.max(1, ...pontos.map((p) => p.valor));
  return (
    <figure className="space-y-2">
      <figcaption className="font-semibold text-slate-900">{titulo}</figcaption>
      {pontos.length === 0 ? (
        <p className="text-sm text-slate-500">Nada neste mês.</p>
      ) : (
        <ul className="space-y-2">
          {pontos.map((p, i) => (
            <li key={i} title={`${p.rotulo}: ${p.texto}`}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate text-slate-800">{p.rotulo}</span>
                <span className="shrink-0 font-medium text-slate-900">{p.texto}</span>
              </div>
              <div className="mt-1 h-3 rounded-r-[4px] bg-slate-100">
                <div className={`h-3 rounded-r-[4px] ${p.destaque ? "bg-blue-700" : "bg-blue-500"}`} style={{ width: `${Math.max(1, (p.valor / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {pontos.length > 0 && <Tabela rotulo={rotuloTabela} pontos={pontos} />}
    </figure>
  );
}

function Tabela({ rotulo, pontos }: { rotulo: string; pontos: Ponto[] }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs font-semibold text-blue-600 hover:underline">Ver em tabela</summary>
      <table className="mt-2 w-full text-left">
        <thead>
          <tr className="text-xs text-slate-500">
            <th className="py-1 font-medium">{rotulo}</th>
            <th className="py-1 text-right font-medium">Valor</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {pontos.map((p, i) => (
            <tr key={i}>
              <td className="py-1 text-slate-800">{p.rotulo}</td>
              <td className="py-1 text-right text-slate-900">{p.texto}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
