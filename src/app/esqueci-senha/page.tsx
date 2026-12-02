import type { Metadata } from "next";
import { CartaoAcesso } from "@/components/ui";
import { FormEsqueci } from "./form";

export const metadata: Metadata = { title: "Esqueci minha senha | Sistema do Salão" };

export default function PaginaEsqueci() {
  return (
    <CartaoAcesso titulo="Esqueci minha senha" subtitulo="Digite o e-mail da sua conta. Vamos mandar um link para você criar uma senha nova.">
      <FormEsqueci />
    </CartaoAcesso>
  );
}
