"use client";

import { Check, ChevronLeft, Clock, UserRound } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  horaBrasilia,
  horariosParaEscolher,
  periodoDoDia,
  profissionaisPara,
  totais,
  type HorarioLivre,
  type ProfissionalLink,
  type ServicoLink,
} from "@/lib/carrinho-online";
import { formatarDuracao, formatarReais } from "@/lib/dinheiro";
import { nomeDiaSemana, somarDiasData } from "@/lib/recorrencia";
import { buscarHorarios } from "./acoes";

type Etapa = "servicos" | "profissional" | "horario" | "resumo";

const cartao = "rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200";
const botaoPrincipal = "w-full rounded-xl bg-blue-600 px-5 py-3.5 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
const dataExtenso = (d: string) => `${nomeDiaSemana(d)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;

export default function Agendar(p: {
  slug: string;
  servicos: ServicoLink[];
  profissionais: ProfissionalLink[];
  mostrarPreco: boolean;
  agruparCategoria: boolean;
  hoje: string;
  janelaDias: number;
}) {
  const [etapa, setEtapa] = useState<Etapa>("servicos");
  const [carrinho, setCarrinho] = useState<string[]>([]);
  const [profId, setProfId] = useState<string | null>(null); // null = qualquer um disponível
  const [dia, setDia] = useState(p.hoje);
  const [horarios, setHorarios] = useState<HorarioLivre[] | null>(null);
  const [erro, setErro] = useState("");
  const [escolhido, setEscolhido] = useState<HorarioLivre | null>(null);
  const [buscando, iniciar] = useTransition();

  const aptos = useMemo(() => profissionaisPara(carrinho, p.profissionais), [carrinho, p.profissionais]);
  const prof = p.profissionais.find((x) => x.id === (escolhido?.prof ?? profId)) ?? null;
  const total = totais(carrinho, p.servicos, prof);
  const ordem = p.profissionais.map((x) => x.id);
  const dias = useMemo(() => Array.from({ length: p.janelaDias + 1 }, (_, i) => somarDiasData(p.hoje, i)), [p.hoje, p.janelaDias]);
  const opcoes = horarios ? horariosParaEscolher(horarios, ordem, profId) : [];

  // Busca os horários do dia escolhido (o banco calcula; aqui só se mostra).
  useEffect(() => {
    if (etapa !== "horario" || carrinho.length === 0) return;
    iniciar(async () => {
      setErro("");
      setHorarios(null);
      const r = await buscarHorarios(p.slug, carrinho, dia, profId);
      if (r === null) setErro("Não foi possível carregar os horários. Tente de novo.");
      setHorarios(r ?? []);
    });
  }, [etapa, dia, profId, carrinho, p.slug]);

  function alternar(id: string) {
    setCarrinho((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
    setEscolhido(null);
  }

  const grupos = p.agruparCategoria
    ? [...new Set(p.servicos.map((s) => s.categoria))].map((cat) => ({ cat, lista: p.servicos.filter((s) => s.categoria === cat) }))
    : [{ cat: "", lista: p.servicos }];

  const voltar = (para: Etapa) => (
    <button type="button" onClick={() => setEtapa(para)} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:underline">
      <ChevronLeft aria-hidden className="h-4 w-4" /> Voltar
    </button>
  );

  const resumoTotal = (
    <p className="text-sm text-slate-700">
      {carrinho.length} {carrinho.length === 1 ? "serviço" : "serviços"} · {formatarDuracao(total.minutos)}
      {p.mostrarPreco && total.preco !== null && <> · {formatarReais(total.preco)}</>}
    </p>
  );

  // 1. Serviços
  if (etapa === "servicos")
    return (
      <div className="space-y-4 pb-28">
        <h1 className="text-xl font-semibold text-slate-900">Escolha os serviços</h1>
        {grupos.map((g) => (
          <section key={g.cat} className="space-y-2">
            {g.cat && <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{g.cat}</h2>}
            <ul className="space-y-2">
              {g.lista.map((s) => {
                const marcado = carrinho.includes(s.id);
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => alternar(s.id)}
                      aria-pressed={marcado}
                      className={`flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ${
                        marcado ? "ring-2 ring-blue-600" : "ring-slate-200 hover:ring-slate-300"
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${marcado ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300"}`}
                      >
                        {marcado && <Check aria-hidden className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium text-slate-900">{s.nome}</span>
                        <span className="block text-sm text-slate-500">
                          {formatarDuracao(s.duracao_min)}
                          {p.mostrarPreco && s.preco_centavos !== null && <> · {formatarReais(s.preco_centavos)}</>}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {carrinho.length > 0 && (
          <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
            <div className="mx-auto max-w-2xl space-y-2">
              {resumoTotal}
              {aptos.length === 0 ? (
                <p className="text-sm text-red-700">Nenhum profissional faz todos esses serviços juntos. Tire algum para continuar.</p>
              ) : (
                <button type="button" onClick={() => setEtapa("profissional")} className={botaoPrincipal}>
                  Continuar
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );

  // 2. Profissional
  if (etapa === "profissional")
    return (
      <div className="space-y-3">
        {voltar("servicos")}
        <h1 className="text-xl font-semibold text-slate-900">Com quem?</h1>
        <ul className="space-y-2">
          {[null, ...aptos].map((x) => {
            const t = totais(carrinho, p.servicos, x);
            return (
              <li key={x?.id ?? "qualquer"}>
                <button
                  type="button"
                  onClick={() => {
                    setProfId(x?.id ?? null);
                    setEscolhido(null);
                    setEtapa("horario");
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200 hover:ring-blue-400"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700">
                    <UserRound aria-hidden className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium text-slate-900">{x ? x.nome : "Qualquer profissional disponível"}</span>
                    {x && (
                      <span className="block text-sm text-slate-500">
                        {formatarDuracao(t.minutos)}
                        {p.mostrarPreco && t.preco !== null && <> · {formatarReais(t.preco)}</>}
                      </span>
                    )}
                    {!x && <span className="block text-sm text-slate-500">Mostra mais horários</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );

  // 3. Dia e horário
  if (etapa === "horario")
    return (
      <div className="space-y-4">
        {voltar("profissional")}
        <h1 className="text-xl font-semibold text-slate-900">Quando?</h1>
        <p className="text-sm text-slate-600">{profId ? `Com ${p.profissionais.find((x) => x.id === profId)?.nome}` : "Com qualquer profissional disponível"}</p>
        <div className="-mx-4 overflow-x-auto px-4" role="radiogroup" aria-label="Dia">
          <div className="flex gap-2 pb-1">
            {dias.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={d === dia}
                onClick={() => setDia(d)}
                className={`flex w-16 shrink-0 flex-col items-center rounded-xl px-2 py-2 text-sm ring-1 ${
                  d === dia ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-200 hover:ring-slate-300"
                }`}
              >
                <span className="text-xs">{d === p.hoje ? "Hoje" : nomeDiaSemana(d).slice(0, 3)}</span>
                <span className="font-semibold">{d.slice(8, 10)}/{d.slice(5, 7)}</span>
              </button>
            ))}
          </div>
        </div>

        <section className={cartao} aria-live="polite">
          <p className="mb-3 text-sm font-medium text-slate-800">{dataExtenso(dia)}</p>
          {erro && <p className="text-sm text-red-700">{erro}</p>}
          {buscando || horarios === null ? (
            <p className="text-sm text-slate-500">Procurando horários...</p>
          ) : opcoes.length === 0 ? (
            <p className="text-sm text-slate-600">Nenhum horário livre neste dia. Escolha outro dia.</p>
          ) : (
            (["Manhã", "Tarde", "Noite"] as const).map((per) => {
              const doPeriodo = opcoes.filter((h) => periodoDoDia(h.inicio) === per);
              if (doPeriodo.length === 0) return null;
              return (
                <div key={per} className="mb-3 last:mb-0">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{per}</p>
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                    {doPeriodo.map((h) => (
                      <button
                        key={h.inicio}
                        type="button"
                        onClick={() => {
                          setEscolhido(h);
                          setEtapa("resumo");
                        }}
                        className="rounded-lg bg-slate-50 py-2.5 text-sm font-semibold text-slate-900 ring-1 ring-slate-200 hover:bg-blue-50 hover:ring-blue-400"
                      >
                        {horaBrasilia(h.inicio)}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </section>
      </div>
    );

  // 4. Resumo
  return (
    <div className="space-y-4">
      {voltar("horario")}
      <h1 className="text-xl font-semibold text-slate-900">Confira seu pedido</h1>
      <section className={`${cartao} space-y-3`}>
        <ul className="space-y-1">
          {carrinho.map((id) => {
            const s = p.servicos.find((x) => x.id === id);
            if (!s) return null;
            const t = totais([id], p.servicos, prof);
            return (
              <li key={id} className="flex justify-between gap-3 text-sm">
                <span className="break-words text-slate-900">{s.nome}</span>
                {p.mostrarPreco && t.preco !== null && <span className="shrink-0 text-slate-700">{formatarReais(t.preco)}</span>}
              </li>
            );
          })}
        </ul>
        <div className="space-y-1 border-t border-slate-100 pt-3 text-sm text-slate-700">
          <p className="flex items-center gap-2">
            <UserRound aria-hidden className="h-4 w-4 text-slate-500" /> {prof?.nome}
          </p>
          <p className="flex items-center gap-2">
            <Clock aria-hidden className="h-4 w-4 text-slate-500" />
            {dataExtenso(dia)} às {escolhido && horaBrasilia(escolhido.inicio)} · {formatarDuracao(total.minutos)}
          </p>
        </div>
        {p.mostrarPreco && total.preco !== null && (
          <p className="flex justify-between border-t border-slate-100 pt-3 font-semibold text-slate-900">
            <span>Total</span>
            <span>{formatarReais(total.preco)}</span>
          </p>
        )}
      </section>
      <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
        Em breve: aqui você informa nome e celular e confirma pelo código enviado ao WhatsApp.
      </p>
      <button type="button" disabled className={botaoPrincipal}>
        Confirmar
      </button>
    </div>
  );
}
