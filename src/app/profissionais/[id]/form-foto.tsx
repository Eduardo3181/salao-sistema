"use client";

import { Camera, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Mensagem } from "@/components/ui";
import { salvarFotoProfissional } from "../acoes";

/** Diminui a foto no próprio aparelho (quadrada, 400 px, JPG) para ficar leve e caber no limite de 1 MB. */
async function prepararFoto(arquivo: File): Promise<Blob> {
  const imagem = await createImageBitmap(arquivo);
  const lado = Math.min(imagem.width, imagem.height);
  const tela = document.createElement("canvas");
  tela.width = 400;
  tela.height = 400;
  const ctx = tela.getContext("2d");
  if (!ctx) throw new Error("sem canvas");
  ctx.drawImage(imagem, (imagem.width - lado) / 2, (imagem.height - lado) / 2, lado, lado, 0, 0, 400, 400);
  return await new Promise<Blob>((ok, falha) => tela.toBlob((b) => (b ? ok(b) : falha(new Error("sem imagem"))), "image/jpeg", 0.85));
}

/** Foto do profissional (pedido da dona, 13/12/2026): aparece na agenda ao lado do nome. Só a equipe vê. */
export default function FormFoto({ profissionalId, nome, fotoUrl }: { profissionalId: string; nome: string; fotoUrl: string | null }) {
  const router = useRouter();
  const [previa, setPrevia] = useState<string | null>(null);
  const [arquivo, setArquivo] = useState<Blob | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "erro" | "aviso"; texto: string } | null>(null);
  const [enviando, enviar] = useTransition();
  const mostrada = previa ?? fotoUrl;

  const mandar = (tirar: boolean) =>
    enviar(async () => {
      setAviso(null);
      const form = new FormData();
      form.set("id", profissionalId);
      if (tirar) form.set("tirar", "sim");
      else if (arquivo) form.set("foto", new File([arquivo], "foto.jpg", { type: "image/jpeg" }));
      const r = await salvarFotoProfissional(form);
      if (r.erro) setAviso({ tipo: "erro", texto: r.erro });
      else {
        setAviso({ tipo: "aviso", texto: r.ok ?? "Pronto." });
        setArquivo(null);
        setPrevia(null);
        router.refresh();
      }
    });

  return (
    <div className="space-y-3">
      {aviso && <Mensagem tipo={aviso.tipo}>{aviso.texto}</Mensagem>}
      <div className="flex items-center gap-4">
        {mostrada ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mostrada} alt={`Foto de ${nome}`} className="h-20 w-20 shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
        ) : (
          <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400 ring-1 ring-slate-200">
            <UserRound aria-hidden className="h-9 w-9" />
          </span>
        )}
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 ring-1 ring-blue-300 hover:bg-blue-50">
            <Camera aria-hidden className="h-4 w-4" /> {mostrada ? "Trocar foto" : "Escolher foto"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setAviso(null);
                try {
                  const b = await prepararFoto(f);
                  setArquivo(b);
                  setPrevia(URL.createObjectURL(b));
                } catch {
                  setAviso({ tipo: "erro", texto: "Não foi possível abrir essa imagem. Tente outra foto (JPG, PNG ou WEBP)." });
                }
              }}
            />
          </label>
          {fotoUrl && !previa && (
            <button
              type="button"
              disabled={enviando}
              onClick={() => mandar(true)}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-50 disabled:opacity-50"
            >
              Tirar foto
            </button>
          )}
        </div>
      </div>
      {previa && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={enviando}
            onClick={() => mandar(false)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {enviando ? "Salvando..." : "Salvar foto"}
          </button>
          <button
            type="button"
            disabled={enviando}
            onClick={() => {
              setPrevia(null);
              setArquivo(null);
            }}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
          >
            Cancelar
          </button>
        </div>
      )}
      <p className="text-xs text-slate-500">Aparece na agenda, ao lado do nome. Só a equipe do salão vê; não aparece no link de agendamento.</p>
    </div>
  );
}
