"use client";

const dois = (n: number) => String(n).padStart(2, "0");
const HORAS = Array.from({ length: 24 }, (_, h) => dois(h));
const MINUTOS = Array.from({ length: 12 }, (_, i) => dois(i * 5));

/**
 * Horário em duas listas: hora (00 a 23) e minutos (00 a 55, de 5 em 5). As listas têm começo e fim.
 * Substitui o relógio do navegador, que gira sem parar (pedido da dona, 28/12/2026).
 * Um horário já salvo fora do passo de 5 minutos continua aparecendo na lista.
 */
export function CampoHora({
  valor,
  aoMudar,
  rotulo,
  disabled,
  className = "",
}: {
  /** "HH:MM" */
  valor: string;
  aoMudar: (hora: string) => void;
  /** Nome do campo, na tela e para leitores de tela. */
  rotulo: string;
  disabled?: boolean;
  className?: string;
}) {
  const [h, m] = valor.split(":");
  const minutos = MINUTOS.includes(m) ? MINUTOS : [...MINUTOS, m].sort();
  return (
    <div role="group" aria-label={rotulo}>
      <span className="text-sm text-slate-700">{rotulo}</span>
      <div className="mt-1 flex items-center gap-1">
        <select value={h} disabled={disabled} onChange={(e) => aoMudar(`${e.target.value}:${m}`)} aria-label={`${rotulo}: hora`} className={`${className} min-w-0 px-2!`}>
          {HORAS.map((x) => <option key={x}>{x}</option>)}
        </select>
        <span aria-hidden className="text-slate-500">:</span>
        <select value={m} disabled={disabled} onChange={(e) => aoMudar(`${h}:${e.target.value}`)} aria-label={`${rotulo}: minutos`} className={`${className} min-w-0 px-2!`}>
          {minutos.map((x) => <option key={x}>{x}</option>)}
        </select>
      </div>
    </div>
  );
}
