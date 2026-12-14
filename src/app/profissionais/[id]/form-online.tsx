"use client";

import { useActionState, useState } from "react";
import { Botao, Mensagem } from "@/components/ui";
import { centavosParaTexto } from "@/lib/dinheiro";
import { salvarOnlineProfissional } from "../acoes";

export type ServicoOnline = {
  id: string;
  nome: string;
  categoria: string;
  duracao_min: number;
  preco_centavos: number;
  ativo: boolean;
};
export type Marcacao = { servico_id: string; duracao_min: number | null; preco_centavos: number | null };

const campoPequeno =
  "w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";

/**
 * Agendamento online da profissional: aparecer no link e quais serviços ela faz.
 * Duração e preço próprios são opcionais (vazio = o do cadastro do serviço).
 */
export default function FormOnline({
  profissionalId,
  mostrarNoLink,
  servicos,
  marcacoes,
}: {
  profissionalId: string;
  mostrarNoLink: boolean;
  servicos: ServicoOnline[];
  marcacoes: Marcacao[];
}) {
  const [estado, acao, carregando] = useActionState(salvarOnlineProfissional, undefined);
  const porServico = new Map(marcacoes.map((m) => [m.servico_id, m]));
  const [marcados, setMarcados] = useState(() => new Set(marcacoes.map((m) => m.servico_id)));
  // Inativos só aparecem se já estiverem marcados (para poder desmarcar).
  const visiveis = servicos.filter((s) => s.ativo || marcados.has(s.id));
  const categorias = [...new Set(visiveis.map((s) => s.categoria))];
  const alternar = (id: string, ligado: boolean) =>
    setMarcados((atual) => {
      const novo = new Set(atual);
      if (ligado) novo.add(id);
      else novo.delete(id);
      return novo;
    });

  if (servicos.length === 0) return <p className="text-sm text-slate-500">Cadastre primeiro os serviços em Serviços.</p>;

  return (
    <form action={acao} className="space-y-4">
      {estado?.erro && <Mensagem tipo="erro">{estado.erro}</Mensagem>}
      {estado?.ok && <Mensagem tipo="aviso">{estado.ok}</Mensagem>}
      <input type="hidden" name="profissional_id" value={profissionalId} />

      <label className="flex items-start gap-3 rounded-lg px-3 py-2.5 ring-1 ring-slate-200">
        <input type="checkbox" name="mostrar_no_link" defaultChecked={mostrarNoLink} className="mt-0.5 h-5 w-5 accent-blue-600" />
        <span>
          <span className="block text-sm font-medium text-slate-900">Aparece no link de agendamento online</span>
          <span className="block text-xs text-slate-500">Desligado, as clientes não veem este profissional no link. A agenda da equipe continua igual.</span>
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-700">
          <strong>{marcados.size}</strong> de {visiveis.length} serviços marcados
        </p>
        <span className="flex gap-3 text-sm font-semibold">
          <button type="button" className="text-blue-600 hover:underline" onClick={() => setMarcados(new Set(visiveis.map((s) => s.id)))}>
            Marcar todos
          </button>
          <button type="button" className="text-slate-600 hover:underline" onClick={() => setMarcados(new Set())}>
            Desmarcar todos
          </button>
        </span>
      </div>
      {marcados.size === 0 && (
        <Mensagem tipo="aviso">Nenhum serviço marcado: este profissional não aparece no link de agendamento online.</Mensagem>
      )}
      <p className="text-xs text-slate-500">
        Duração e preço próprios são opcionais: vazio usa o do cadastro do serviço. Valem no link, na agenda e na comanda (o que já foi lançado não muda).
      </p>

      {categorias.map((cat) => (
        <fieldset key={cat} className="space-y-1">
          <legend className="sr-only">{cat}</legend>
          <CabecalhoCategoria
            nome={cat}
            ids={visiveis.filter((s) => s.categoria === cat).map((s) => s.id)}
            marcados={marcados}
            setMarcados={setMarcados}
          />
          {visiveis
            .filter((s) => s.categoria === cat)
            .map((s) => {
              const m = porServico.get(s.id);
              const ligado = marcados.has(s.id);
              return (
                <div key={s.id} className="grid grid-cols-[1fr_5rem_6rem] items-center gap-2 rounded-lg px-2 py-1.5 ring-1 ring-slate-100">
                  <label className="flex min-w-0 items-center gap-2 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      name="servico"
                      value={s.id}
                      checked={ligado}
                      onChange={(e) => alternar(s.id, e.target.checked)}
                      className="h-5 w-5 shrink-0 accent-blue-600"
                    />
                    <span className={`break-words ${s.ativo ? "" : "text-slate-400 line-through"}`}>{s.nome}</span>
                    <input type="hidden" name={`nome_${s.id}`} value={s.nome} />
                  </label>
                  <input
                    name={`duracao_${s.id}`}
                    inputMode="numeric"
                    disabled={!ligado}
                    defaultValue={m?.duracao_min ?? ""}
                    placeholder={`${s.duracao_min} min`}
                    aria-label={`${s.nome}: duração própria em minutos`}
                    className={campoPequeno}
                  />
                  <input
                    name={`preco_${s.id}`}
                    inputMode="decimal"
                    disabled={!ligado}
                    defaultValue={m?.preco_centavos != null ? centavosParaTexto(Number(m.preco_centavos)) : ""}
                    placeholder={`R$ ${centavosParaTexto(s.preco_centavos)}`}
                    aria-label={`${s.nome}: preço próprio`}
                    className={campoPequeno}
                  />
                </div>
              );
            })}
        </fieldset>
      ))}

      <Botao type="submit" carregando={carregando}>
        Salvar agendamento online
      </Botao>
    </form>
  );
}

/** Atalho por categoria (decisão da dona, 13/12/2026): marca ou desmarca todos os serviços da categoria de uma vez. */
function CabecalhoCategoria({
  nome,
  ids,
  marcados,
  setMarcados,
}: {
  nome: string;
  ids: string[];
  marcados: Set<string>;
  setMarcados: (f: (atual: Set<string>) => Set<string>) => void;
}) {
  const todos = ids.length > 0 && ids.every((id) => marcados.has(id));
  return (
    <div className="mb-1 flex items-center justify-between gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{nome}</span>
      <button
        type="button"
        onClick={() =>
          setMarcados((atual) => {
            const novo = new Set(atual);
            for (const id of ids) {
              if (todos) novo.delete(id);
              else novo.add(id);
            }
            return novo;
          })
        }
        className={`text-xs font-semibold hover:underline ${todos ? "text-slate-600" : "text-blue-600"}`}
      >
        {todos ? `Desmarcar ${nome}` : `Marcar todos de ${nome}`}
      </button>
    </div>
  );
}
