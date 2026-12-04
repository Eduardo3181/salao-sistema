"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Botao, Campo, Mensagem } from "@/components/ui";
import { centavosParaTexto } from "@/lib/dinheiro";
import type { Categoria, Servico } from "@/lib/servicos";
import { salvarServico } from "./acoes";

/** Valor da opção "+ Nova categoria..." (o servidor reconhece o mesmo texto em acoes.ts). */
const NOVA_CATEGORIA = "__nova__";

export default function FormServico({ categorias, servico }: { categorias: Categoria[]; servico?: Servico }) {
  const [estado, acao, carregando] = useActionState(salvarServico, undefined);
  // Depois de um erro, reaproveita o que a pessoa tinha digitado.
  const v = estado?.valores;
  return <Formulario key={JSON.stringify(v ?? {})} categorias={categorias} servico={servico} valores={v} erro={estado?.erro} acao={acao} carregando={carregando} />;
}

function Formulario({
  categorias,
  servico,
  valores: v,
  erro,
  acao,
  carregando,
}: {
  categorias: Categoria[];
  servico?: Servico;
  valores?: Record<string, string>;
  erro?: string;
  acao: (form: FormData) => void;
  carregando: boolean;
}) {
  // Na edição, mostra também a categoria atual mesmo se estiver desativada.
  const opcoes = categorias.filter((c) => c.ativo || c.id === servico?.categoria_id);
  // Sem nenhuma categoria ainda, já começa em "nova categoria".
  const [categoria, setCategoria] = useState(v?.categoria_id ?? servico?.categoria_id ?? (opcoes.length === 0 ? NOVA_CATEGORIA : ""));
  const campo =
    "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";

  return (
    <form action={acao} className="space-y-4">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      {servico && <input type="hidden" name="id" value={servico.id} />}

      <Campo rotulo="Nome do serviço" name="nome" required minLength={2} maxLength={120} defaultValue={v?.nome ?? servico?.nome} placeholder="Ex.: Corte feminino" />

      <label className="block">
        <span className="text-sm font-medium text-slate-700">Categoria</span>
        <select name="categoria_id" required value={categoria} onChange={(e) => setCategoria(e.target.value)} className={campo}>
          <option value="" disabled>
            Escolha...
          </option>
          {opcoes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
          <option value={NOVA_CATEGORIA}>+ Nova categoria...</option>
        </select>
      </label>
      {categoria === NOVA_CATEGORIA && (
        <Campo
          rotulo="Nome da nova categoria"
          name="nova_categoria"
          required
          minLength={2}
          maxLength={60}
          autoFocus
          defaultValue={v?.nova_categoria}
          placeholder="Ex.: Cabelo, Unhas, Estética"
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <Campo
          rotulo="Duração (minutos)"
          name="duracao_min"
          type="number"
          inputMode="numeric"
          min={5}
          max={720}
          step={5}
          required
          defaultValue={v?.duracao_min ?? servico?.duracao_min ?? 30}
        />
        <Campo
          rotulo="Preço (R$)"
          name="preco"
          inputMode="decimal"
          required
          placeholder="80,00"
          defaultValue={v?.preco ?? (servico ? centavosParaTexto(servico.preco_centavos) : "")}
        />
      </div>

      <Botao type="submit" carregando={carregando}>
        {servico ? "Salvar alterações" : "Cadastrar serviço"}
      </Botao>
      <Link href="/servicos" className="block text-center text-sm font-semibold text-slate-600 hover:underline">
        Cancelar
      </Link>
    </form>
  );
}
