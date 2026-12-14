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
  const [temPausa, setTemPausa] = useState(v ? v.tem_pausa === "on" : (servico?.duracao_espera_min ?? 0) > 0);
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

      <fieldset className="space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
        <legend className="sr-only">Pausa e limpeza</legend>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            name="tem_pausa"
            checked={temPausa}
            onChange={(e) => setTemPausa(e.target.checked)}
            className="mt-0.5 h-5 w-5 accent-blue-600"
          />
          <span>
            <span className="block text-sm font-medium text-slate-900">Tem pausa no meio (produto agindo)</span>
            <span className="block text-xs text-slate-500">
              Ex.: aplica a cor em 30 min, pausa de 35 min, depois lava e finaliza. Na pausa, o profissional fica livre para outra cliente no
              agendamento online.
            </span>
          </span>
        </label>
        {temPausa && (
          <div className="grid grid-cols-2 gap-3">
            <Campo
              rotulo="Pausa começa depois de (min)"
              name="espera_apos_min"
              type="number"
              inputMode="numeric"
              min={5}
              max={715}
              step={5}
              required
              defaultValue={v?.espera_apos_min ?? (servico?.espera_apos_min || 30)}
            />
            <Campo
              rotulo="Duração da pausa (min)"
              name="duracao_espera_min"
              type="number"
              inputMode="numeric"
              min={5}
              max={480}
              step={5}
              required
              defaultValue={v?.duracao_espera_min ?? (servico?.duracao_espera_min || 30)}
            />
          </div>
        )}
        <Campo
          rotulo="Limpeza ou preparo depois (min, opcional)"
          name="duracao_preparo_min"
          type="number"
          inputMode="numeric"
          min={0}
          max={120}
          step={5}
          defaultValue={v?.duracao_preparo_min ?? servico?.duracao_preparo_min ?? 0}
        />
        <p className="text-xs text-slate-500">A duração acima é o tempo total da cliente, com a pausa. A limpeza é somada só nos horários do agendamento online.</p>
      </fieldset>

      <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
        <input
          type="checkbox"
          name="mostrar_no_link"
          defaultChecked={v ? v.mostrar_no_link === "on" : (servico?.mostrar_no_link ?? true)}
          className="mt-0.5 h-5 w-5 accent-blue-600"
        />
        <span>
          <span className="block text-sm font-medium text-slate-900">Aparece no agendamento online</span>
          <span className="block text-xs text-slate-500">
            Desmarque para o serviço não aparecer no link do salão. Ele continua na agenda e na comanda.
          </span>
        </span>
      </label>

      <Botao type="submit" carregando={carregando}>
        {servico ? "Salvar alterações" : "Cadastrar serviço"}
      </Botao>
      <Link href="/servicos" className="block text-center text-sm font-semibold text-slate-600 hover:underline">
        Cancelar
      </Link>
    </form>
  );
}
