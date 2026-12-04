"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import EscolherCliente from "@/components/escolher-cliente";
import { Mensagem } from "@/components/ui";
import { abrirComanda } from "../acoes";

export default function Nova({ podeCadastrar }: { podeCadastrar: boolean }) {
  const router = useRouter();
  const [erro, setErro] = useState<string | null>(null);
  // Muda a cada comanda aberta: a busca de cliente volta em branco na próxima vez (o sistema guarda telas já abertas).
  const [versao, setVersao] = useState(0);
  const [abrindo, iniciar] = useTransition();

  return (
    <div className="space-y-3">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      {abrindo ? (
        <p className="text-sm text-slate-500">Abrindo a comanda...</p>
      ) : (
        <EscolherCliente
          key={versao}
          podeCadastrar={podeCadastrar}
          escolhido={null}
          aoEscolher={(c) =>
            iniciar(async () => {
              const r = await abrirComanda(c.id);
              if (!r.ok) return setErro(r.erro);
              setErro(null);
              setVersao((v) => v + 1);
              router.push(`/comandas/${r.dados}`);
            })
          }
        />
      )}
    </div>
  );
}
