import Link from "next/link";
import { Marca } from "@/components/marca";

// Quem já está logado é levado ao painel pelo proxy.ts.
export default function Inicio() {
  return (
    <main className="flex flex-1 items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-sm text-center">
        <h1 className="flex justify-center">
          <Marca assinatura tamanho="grande" />
        </h1>
        <p className="mt-4 text-slate-600">Gestão inteligente para quem vive de beleza: agenda, comanda, comissão e caixa em um só lugar.</p>
        <div className="mt-8 space-y-3">
          <Link href="/entrar" className="block rounded-lg bg-blue-600 px-4 py-3 font-semibold text-white hover:bg-blue-700">
            Entrar
          </Link>
          <Link href="/criar-conta" className="block rounded-lg bg-white px-4 py-3 font-semibold text-blue-600 ring-1 ring-blue-200 hover:bg-blue-50">
            Criar conta
          </Link>
        </div>
      </div>
    </main>
  );
}
