import type { Metadata } from "next";
import { Suspense } from "react";
import { CartaoAcesso } from "@/components/ui";
import { FormCodigo } from "./form";

export const metadata: Metadata = { title: "Código de verificação | KBLO360" };

export default function PaginaCodigo() {
  return (
    <CartaoAcesso titulo="Código de verificação" subtitulo="Abra o aplicativo de verificação no seu celular e digite o código do KBLO360.">
      <Suspense>
        <FormCodigo />
      </Suspense>
    </CartaoAcesso>
  );
}
