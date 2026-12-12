"use client";

import { useActionState, useState } from "react";
import { salvarHorarios } from "@/app/configuracoes/acoes-horarios";
import { Mensagem } from "@/components/ui";
import { DIAS_SEMANA, horaCurta, OPCOES_ALMOCO, OPCOES_HORA, type HorarioDia } from "@/lib/horarios";

const estiloSelect =
  "rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-400";

/**
 * Horário de funcionamento por dia da semana.
 * Sem profissionalId: horário do salão. Com profissionalId: horário próprio da profissional,
 * com a opção "segue o horário do salão".
 */
export default function FormHorarios({ dias, profissionalId }: { dias: HorarioDia[]; profissionalId?: string }) {
  const [estado, acao, carregando] = useActionState(salvarHorarios, undefined);
  const porDia = new Map(dias.map((d) => [d.dia_semana, d]));
  const [segueSalao, setSegueSalao] = useState(Boolean(profissionalId) && dias.length === 0);
  const [abertos, setAbertos] = useState<boolean[]>(DIAS_SEMANA.map((_, d) => porDia.has(d)));
  const [almocos, setAlmocos] = useState<boolean[]>(DIAS_SEMANA.map((_, d) => Boolean(porDia.get(d)?.almoco_inicio)));

  return (
    <form action={acao} className="space-y-4">
      {estado?.erro && <Mensagem tipo="erro">{estado.erro}</Mensagem>}
      {estado?.ok && <Mensagem tipo="aviso">{estado.ok}</Mensagem>}
      {profissionalId && <input type="hidden" name="profissional_id" value={profissionalId} />}

      {profissionalId && (
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            name="segue_salao"
            checked={segueSalao}
            onChange={(e) => setSegueSalao(e.target.checked)}
            className="h-5 w-5 accent-blue-600"
          />
          <span className="text-sm font-medium text-slate-900">Segue o horário do salão</span>
        </label>
      )}

      {!segueSalao && (
        <ul className="divide-y divide-slate-100">
          {DIAS_SEMANA.map((nome, d) => {
            const atual = porDia.get(d);
            return (
              <li key={d} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <label className="flex w-32 items-center gap-2">
                  <input
                    type="checkbox"
                    name={`aberto_${d}`}
                    checked={abertos[d]}
                    onChange={(e) => setAbertos((a) => a.map((v, i) => (i === d ? e.target.checked : v)))}
                    className="h-5 w-5 accent-blue-600"
                  />
                  <span className="text-sm font-medium text-slate-900">{nome}</span>
                </label>
                {abertos[d] ? (
                  <span className="flex items-center gap-2 text-sm text-slate-600">
                    <select name={`abre_${d}`} defaultValue={atual ? horaCurta(atual.abre) : "09:00"} className={estiloSelect} aria-label={`${nome}: abre`}>
                      {OPCOES_HORA.map((h) => <option key={h}>{h}</option>)}
                    </select>
                    às
                    <select name={`fecha_${d}`} defaultValue={atual ? horaCurta(atual.fecha) : "19:00"} className={estiloSelect} aria-label={`${nome}: fecha`}>
                      {OPCOES_HORA.map((h) => <option key={h}>{h}</option>)}
                    </select>
                  </span>
                ) : null}
                {abertos[d] ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm text-slate-600 sm:ml-auto">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name={`almoco_${d}`}
                        checked={almocos[d]}
                        onChange={(e) => setAlmocos((a) => a.map((v, i) => (i === d ? e.target.checked : v)))}
                        className="h-4 w-4 accent-blue-600"
                      />
                      Almoço
                    </label>
                    {almocos[d] && (
                      <>
                        <select
                          name={`almoco_ini_${d}`}
                          defaultValue={atual?.almoco_inicio ? horaCurta(atual.almoco_inicio) : "12:00"}
                          className={estiloSelect}
                          aria-label={`${nome}: almoço começa`}
                        >
                          {OPCOES_ALMOCO.map((h) => <option key={h}>{h}</option>)}
                        </select>
                        às
                        <select
                          name={`almoco_fim_${d}`}
                          defaultValue={atual?.almoco_fim ? horaCurta(atual.almoco_fim) : "13:00"}
                          className={estiloSelect}
                          aria-label={`${nome}: almoço termina`}
                        >
                          {OPCOES_ALMOCO.map((h) => <option key={h}>{h}</option>)}
                        </select>
                      </>
                    )}
                  </span>
                ) : (
                  <span className="text-sm text-slate-400">Fechado</span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <button
        disabled={carregando}
        className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
      >
        {carregando ? "Salvando..." : "Salvar horários"}
      </button>
    </form>
  );
}
