/**
 * Marca KBLO360: ícone do "K" e nome.
 * Versão simples, desenhada a partir do conceito da dona: "K" branco sobre azul cobalto,
 * com a perna de cima curva (a mecha) e o ponto verde de "online" ao lado do nome.
 */

export function IconeK({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="15" fill="#2563EB" />
      <rect x="17" y="13" width="9" height="38" rx="2.5" fill="#fff" />
      <path d="M27 35 C35 31 41 23 47 13" stroke="#fff" strokeWidth="8" strokeLinecap="round" fill="none" />
      <path d="M31 34 L47 51" stroke="#fff" strokeWidth="8" strokeLinecap="round" />
    </svg>
  );
}

/** Logo horizontal: ícone + KBLO360 (+ "Gestão inteligente", se pedido). */
export function Marca({
  assinatura = false,
  tamanho = "normal",
  escuro = false,
}: {
  assinatura?: boolean;
  tamanho?: "pequeno" | "normal" | "grande";
  escuro?: boolean; // sobre fundo escuro (menu lateral): nome em branco
}) {
  const icone = tamanho === "grande" ? "h-12 w-12" : tamanho === "pequeno" ? "h-6 w-6" : "h-8 w-8";
  const nome = tamanho === "grande" ? "text-3xl" : tamanho === "pequeno" ? "text-base" : "text-xl";
  return (
    <span className="inline-flex items-center gap-2.5">
      <IconeK className={icone} />
      <span className="flex flex-col leading-none">
        <span className={`relative self-start font-extrabold tracking-tight ${escuro ? "text-white" : "text-slate-900"} ${nome}`}>
          KBLO360
          <span aria-hidden className="absolute -right-2.5 top-0 h-2 w-2 rounded-full bg-emerald-500" />
        </span>
        {assinatura && <span className="mt-1 text-[0.65rem] font-semibold uppercase tracking-[0.18em] text-slate-500">Gestão inteligente</span>}
      </span>
    </span>
  );
}
