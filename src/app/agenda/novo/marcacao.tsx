"use client";

import { Check, Plus, Repeat, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { BuscarOpcao } from "@/components/buscar-opcao";
import { CampoDuracao } from "@/components/campo-duracao";
import { CampoHora } from "@/components/campo-hora";
import EscolherCliente from "@/components/escolher-cliente";
import { Mensagem } from "@/components/ui";
import { lerHora, minutosParaHora } from "@/lib/agenda";
import { formatarDuracao, formatarReais } from "@/lib/dinheiro";
import { aplicarModos, fimGeral, modoAoTrocarProfissional, NOME_MODO, novaLinha, type LinhaMarcacao, type ModoHorario } from "@/lib/marcacao";
import { dataCurta, dataLimite, datasDaRepeticao, nomeDiaSemana, REPETICOES, somarDiasData, type Repeticao } from "@/lib/recorrencia";
import { duracaoDaProfissional, fazServico, precoDaProfissional, profissionalParaServico, type Categoria, type PrecosProprios, type QuemFaz, type Servico } from "@/lib/servicos";
import { avisosDaMarcacao, avisosDaRepeticao, cadastrarServicoRapido, marcarHorario, marcarHorarioRecorrente, type ItemMarcacao } from "../acoes";

type Props = {
  dataInicial: string;
  horaInicial: number;
  profissionalInicial: string;
  profissionais: { id: string; nome: string }[];
  categorias: Categoria[];
  servicos: Servico[];
  /** Duração e preço próprios de cada profissional (vazio = o do serviço). */
  proprios: PrecosProprios;
  /** Quem faz cada serviço: a lista de profissionais só mostra quem faz o serviço escolhido (pedido da dona, 29/12/2026). */
  quemFaz: QuemFaz;
  podeCadastrarCliente: boolean;
  podeCadastrarServico: boolean;
  podeEscolherProfissional: boolean;
};

const campo =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500";
const botaoPrincipal = "rounded-lg bg-blue-600 px-5 py-3 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
const botaoSecundario = "rounded-lg px-4 py-3 text-base font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50";
const cartao = "space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200";
const MODOS: ModoHorario[] = ["depois", "junto", "livre"];

/** Marcação em uma tela só: cliente, dia e quantos serviços quiser (com profissionais diferentes, juntos ou em sequência). */
export default function Marcacao(p: Props) {
  const router = useRouter();
  const [cliente, setCliente] = useState<{ id: string; nome: string } | null>(null);
  const [data, setData] = useState(p.dataInicial);
  const [servicos, setServicos] = useState(p.servicos);
  const [categorias, setCategorias] = useState(p.categorias);
  const [contador, setContador] = useState(1);
  const linhaInicial = (): LinhaMarcacao => ({
    chave: "l0",
    servicoId: "",
    profissionalId: p.profissionalInicial,
    modo: "depois",
    inicio: p.horaInicial,
    duracao: 30,
  });
  const [linhas, setLinhas] = useState<LinhaMarcacao[]>(() => [linhaInicial()]);
  // Repetir (pedido da dona, 08/12/2026): toda semana, a cada 15 dias ou todo mês, até a data final escolhida.
  const [repeticao, setRepeticao] = useState<Repeticao | "">("");
  const [ate, setAte] = useState(() => somarDiasData(p.dataInicial, 90));
  const [avisosRep, setAvisosRep] = useState<{ chave: string; lista: { data: string; avisos: string[] }[] } | null>(null);
  const [mesmoAssimEm, setMesmoAssimEm] = useState<string[]>([]);

  /**
   * Deixa a tela em branco. O sistema guarda as telas já abertas para voltar rápido; sem isto,
   * a próxima marcação abriria com a cliente e os serviços da anterior.
   */
  function limpar() {
    setCliente(null);
    setData(p.dataInicial);
    setLinhas([linhaInicial()]);
    setContador(1);
    setRepeticao("");
    setAte(somarDiasData(p.dataInicial, 90));
    setAvisosRep(null);
    setMesmoAssimEm([]);
    setNovoServico(false);
    setConferido(null);
    setCienteDe("");
    setErro("");
  }
  const [novoServico, setNovoServico] = useState(false);
  // Avisos guardados junto com o que foi conferido; se a pessoa mudar algo, volta a "conferindo".
  const [conferido, setConferido] = useState<{ chave: string; avisos: string[] } | null>(null);
  const [cienteDe, setCienteDe] = useState("");
  // Janela "Já existe cliente neste horário. Deseja continuar?" (pedido da dona, 07/12/2026).
  const janela = useRef<HTMLDialogElement>(null);
  const [erro, setErro] = useState("");
  const [enviando, iniciar] = useTransition();

  const servicoPorId = useMemo(() => new Map(servicos.map((s) => [s.id, s])), [servicos]);
  const opcoesServico = useMemo(() => {
    const nomeCategoria = new Map(categorias.map((c) => [c.id, c.nome]));
    return servicos.map((s) => ({
      id: s.id,
      nome: s.nome,
      detalhe: nomeCategoria.get(s.categoria_id),
      extra: `${formatarDuracao(s.duracao_min)} · ${formatarReais(s.preco_centavos)}`,
    }));
  }, [servicos, categorias]);
  const completas = linhas.every((l) => l.servicoId && l.profissionalId);
  const itens: ItemMarcacao[] = linhas
    .filter((l) => l.servicoId && l.profissionalId)
    .map((l) => ({ servicoId: l.servicoId, profissionalId: l.profissionalId, inicio: l.inicio, duracao: l.duracao }));
  const precoDaLinha = (l: LinhaMarcacao) => {
    const s = servicoPorId.get(l.servicoId);
    return s ? precoDaProfissional(p.proprios, l.profissionalId, s.id, s.preco_centavos) : 0;
  };
  const duracaoPadrao = (servicoId: string, profissionalId: string) => {
    const s = servicoPorId.get(servicoId);
    return s ? duracaoDaProfissional(p.proprios, profissionalId, s.id, s.duracao_min) : null;
  };
  const total = linhas.reduce((t, l) => t + precoDaLinha(l), 0);
  const chaveAvisos = JSON.stringify([data, itens]);
  const avisos: string[] | null = itens.length === 0 ? [] : conferido?.chave === chaveAvisos ? conferido.avisos : null;
  const ciente = cienteDe === chaveAvisos;
  const outrasDatas = repeticao ? datasDaRepeticao(data, repeticao, ate).slice(1) : [];
  const chaveRep = JSON.stringify([outrasDatas, itens]);
  const listaRep = outrasDatas.length === 0 ? [] : avisosRep?.chave === chaveRep ? avisosRep.lista : null;
  const comProblema = (listaRep ?? []).filter((x) => x.avisos.length > 0);
  const escolhidas = (listaRep ?? []).filter((x) => x.avisos.length === 0 || mesmoAssimEm.includes(x.data)).map((x) => x.data);

  // Confere cada data da repetição (outra cliente, bloqueio, folga) para a pessoa decidir.
  useEffect(() => {
    const [datas, lista] = JSON.parse(chaveRep) as [string[], ItemMarcacao[]];
    if (datas.length === 0 || lista.length === 0) return;
    let valido = true;
    const t = setTimeout(() => {
      avisosDaRepeticao(datas, lista).then((r) => valido && setAvisosRep({ chave: chaveRep, lista: r }));
    }, 700);
    return () => {
      valido = false;
      clearTimeout(t);
    };
  }, [chaveRep]);
  const setCiente = (sim: boolean) => setCienteDe(sim ? chaveAvisos : "");

  // Confere encaixes, bloqueios e horário de funcionamento enquanto a pessoa preenche.
  useEffect(() => {
    const [dia, lista] = JSON.parse(chaveAvisos) as [string, ItemMarcacao[]];
    if (lista.length === 0) return;
    let valido = true;
    const t = setTimeout(() => {
      avisosDaMarcacao(dia, lista).then((a) => valido && setConferido({ chave: chaveAvisos, avisos: a }));
    }, 500);
    return () => {
      valido = false;
      clearTimeout(t);
    };
  }, [chaveAvisos]);

  function atualizar(novas: LinhaMarcacao[]) {
    setLinhas(aplicarModos(novas));
  }

  function mudarLinha(i: number, mudanca: Partial<LinhaMarcacao>) {
    atualizar(linhas.map((l, k) => (k === i ? { ...l, ...mudanca } : l)));
  }

  /** Coloca o serviço na linha e troca o profissional se o atual não faz esse serviço. */
  function escolherServico(i: number, id: string | null) {
    const l = linhas[i];
    const s = id ? servicoPorId.get(id) : undefined;
    if (!s) return mudarLinha(i, { servicoId: "" });
    const prof = profissionalParaServico(p.quemFaz, s.id, l.profissionalId, p.profissionais);
    mudarLinha(i, {
      servicoId: s.id,
      profissionalId: prof,
      modo: prof === l.profissionalId ? l.modo : modoAoTrocarProfissional(linhas, i, prof),
      duracao: duracaoPadrao(s.id, prof) ?? l.duracao,
    });
  }

  function adicionarLinha(servicoId = "", duracao = 30) {
    const chave = `l${contador}`;
    setContador((c) => c + 1);
    atualizar([...linhas, novaLinha(linhas, servicoId, duracao, p.profissionalInicial, chave)]);
  }

  /** Marca o horário. Com aviso, primeiro pergunta (janela); "mesmoAssim" é a resposta "Sim". */
  function confirmar(mesmoAssim = false) {
    if (!cliente) return setErro("Escolha a cliente.");
    if (!completas) return setErro("Escolha o serviço e o profissional de cada linha (ou remova a linha vazia).");
    setErro("");
    // Tem aviso e a pessoa ainda não confirmou: pergunta antes de marcar.
    if (avisos && avisos.length > 0 && !ciente && !mesmoAssim) {
      janela.current?.showModal();
      return;
    }
    janela.current?.close();
    iniciar(async () => {
      const r = repeticao ? await marcarHorarioRecorrente(cliente.id, data, itens, repeticao, escolhidas) : await marcarHorario(cliente.id, data, itens);
      if (!r.ok) return setErro(r.erro);
      const destino = `/agenda?data=${data}&prof=${itens[0].profissionalId}`;
      limpar();
      router.push(destino);
      router.refresh();
    });
  }

  const nomeProf = (id: string) => p.profissionais.find((x) => x.id === id)?.nome ?? "";

  return (
    <div className="space-y-4">
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}

      {/* Cliente e dia */}
      <section className={cartao}>
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Cliente</p>
          {cliente ? (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-blue-50 px-4 py-3 ring-1 ring-blue-200">
              <span className="flex items-center gap-2 font-semibold text-slate-900">
                <Check aria-hidden className="h-4 w-4 text-blue-600" /> {cliente.nome}
              </span>
              <button type="button" onClick={() => setCliente(null)} className="text-sm font-semibold text-blue-600 hover:underline">
                Trocar
              </button>
            </div>
          ) : (
            <EscolherCliente podeCadastrar={p.podeCadastrarCliente} escolhido={null} aoEscolher={setCliente} />
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Dia</span>
            <input
              type="date"
              value={data}
              onChange={(e) => {
                const d = e.target.value;
                if (!d) return;
                setData(d);
                if (ate <= d || ate > dataLimite(d)) setAte(somarDiasData(d, 90));
              }}
              className={`${campo} mt-1`}
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Repetir</span>
            <select value={repeticao} onChange={(e) => setRepeticao(e.target.value as Repeticao | "")} className={`${campo} mt-1`}>
              <option value="">Não repetir</option>
              {REPETICOES.map((r) => (
                <option key={r.valor} value={r.valor}>
                  {r.rotulo}
                </option>
              ))}
            </select>
          </label>
          {repeticao && (
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Até</span>
              <input
                type="date"
                value={ate}
                min={somarDiasData(data, 1)}
                max={dataLimite(data)}
                onChange={(e) => e.target.value && setAte(e.target.value)}
                className={`${campo} mt-1`}
              />
            </label>
          )}
        </div>
        {repeticao && <p className="text-xs text-slate-500">Dá para repetir por no máximo 6 meses. Depois é só marcar de novo com Repetir.</p>}
      </section>

      {/* Serviços */}
      <section className={cartao}>
        <h2 className="font-semibold text-slate-900">Serviços</h2>
        {linhas.map((l, i) => {
          const servico = servicoPorId.get(l.servicoId);
          const fazem = l.servicoId ? p.profissionais.filter((x) => fazServico(p.quemFaz, l.servicoId, x.id)) : p.profissionais;
          const horaEditavel = i === 0 || l.modo === "livre";
          return (
            <div key={l.chave} className="space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
              <div className="flex items-start gap-2">
                <div className="flex-1">
                  <span className="text-sm text-slate-700">Serviço {linhas.length > 1 ? i + 1 : ""}</span>
                  <BuscarOpcao
                    opcoes={opcoesServico}
                    escolhidoId={l.servicoId}
                    rotulo="Buscar serviço"
                    placeholder="Digite o nome do serviço"
                    vazio="Nenhum serviço com esse nome."
                    focarAoAbrir={i > 0}
                    classeCampo={campo}
                    aoEscolher={(id) => escolherServico(i, id)}
                  />
                </div>
                {linhas.length > 1 && (
                  <button
                    type="button"
                    onClick={() => atualizar(linhas.filter((_, k) => k !== i))}
                    aria-label={`Remover serviço ${i + 1}`}
                    title="Remover este serviço"
                    className="mt-7 rounded-lg p-2.5 text-slate-500 ring-1 ring-slate-300 hover:bg-white hover:text-red-700"
                  >
                    <Trash2 aria-hidden className="h-5 w-5" />
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="text-sm text-slate-700">Profissional</span>
                  <select
                    value={l.profissionalId}
                    disabled={!p.podeEscolherProfissional}
                    onChange={(e) => {
                      const novo = e.target.value;
                      // Se a duração ainda era a padrão da profissional anterior, passa para a da nova.
                      const antes = l.servicoId ? duracaoPadrao(l.servicoId, l.profissionalId) : null;
                      const depois = l.servicoId ? duracaoPadrao(l.servicoId, novo) : null;
                      mudarLinha(i, {
                        profissionalId: novo,
                        modo: modoAoTrocarProfissional(linhas, i, novo),
                        ...(antes !== null && depois !== null && l.duracao === antes ? { duracao: depois } : {}),
                      });
                    }}
                    className={`${campo} mt-1`}
                  >
                    {!l.profissionalId && <option value="">Escolha o profissional</option>}
                    {fazem.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.nome}
                      </option>
                    ))}
                  </select>
                </label>
                <CampoHora
                  rotulo="Começa às"
                  valor={minutosParaHora(l.inicio)}
                  disabled={!horaEditavel}
                  aoMudar={(h) => {
                    const m = lerHora(h);
                    if (m !== null) mudarLinha(i, { inicio: m });
                  }}
                  className={campo}
                />
                <label className="block">
                  <span className="text-sm text-slate-700">Duração (min)</span>
                  <CampoDuracao key={`${l.chave}-${l.servicoId}`} valor={l.duracao} aoMudar={(d) => mudarLinha(i, { duracao: d })} className={`${campo} mt-1`} />
                </label>
              </div>

              {i > 0 && (
                <div role="radiogroup" aria-label={`Horário do serviço ${i + 1}`} className="flex flex-wrap gap-2">
                  {MODOS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={l.modo === m}
                      onClick={() => mudarLinha(i, { modo: m })}
                      className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 ${
                        l.modo === m ? "bg-blue-600 text-white ring-blue-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-100"
                      }`}
                    >
                      {m === "depois" ? `${NOME_MODO.depois} do serviço ${i}` : m === "junto" ? `${NOME_MODO.junto} que o serviço ${i}` : NOME_MODO.livre}
                    </button>
                  ))}
                </div>
              )}

              <p className="text-sm text-slate-600">
                {minutosParaHora(l.inicio)} às {minutosParaHora(l.inicio + l.duracao)} {l.profissionalId ? `com ${nomeProf(l.profissionalId)}` : "· escolha o profissional"}
                {servico && ` · ${formatarReais(precoDaLinha(l))}`}
              </p>
              {fazem.length < p.profissionais.length && (
                <p className="text-xs text-slate-500">Só aparece na lista quem faz este serviço: {fazem.map((x) => x.nome).join(", ")}.</p>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <button type="button" onClick={() => adicionarLinha()} className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-600 hover:underline">
            <Plus aria-hidden className="h-4 w-4" /> Adicionar serviço
          </button>
          {p.podeCadastrarServico && !novoServico && (
            <button type="button" onClick={() => setNovoServico(true)} className="text-sm font-semibold text-slate-600 hover:underline">
              Cadastrar serviço novo
            </button>
          )}
        </div>

        {novoServico && (
          <NovoServico
            categorias={categorias}
            aoCancelar={() => setNovoServico(false)}
            aoCriar={(s, cat) => {
              setServicos((lista) => [...lista, s]);
              if (cat) setCategorias((lista) => [...lista, cat]);
              const vazia = linhas.findIndex((l) => !l.servicoId);
              if (vazia >= 0) mudarLinha(vazia, { servicoId: s.id, duracao: s.duracao_min });
              else adicionarLinha(s.id, s.duracao_min);
              setNovoServico(false);
            }}
          />
        )}
      </section>

      {/* Resumo, avisos e confirmação */}
      <section className={cartao}>
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-slate-600">
            {data.split("-").reverse().join("/")}
            {completas && linhas.length > 0 && ` · das ${minutosParaHora(Math.min(...linhas.map((l) => l.inicio)))} às ${minutosParaHora(fimGeral(linhas))}`}
          </span>
          <span className="text-base font-semibold text-slate-900">Total previsto: {formatarReais(total)}</span>
        </div>

        {itens.length > 0 &&
          (avisos === null ? (
            <p className="text-sm text-slate-500">Conferindo a agenda...</p>
          ) : avisos.length > 0 ? (
            <div className="space-y-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
              <p className="font-semibold">Atenção</p>
              <ul className="list-disc space-y-1 pl-5">
                {avisos.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-emerald-800">
              <Check aria-hidden className="h-4 w-4" /> Horário livre na agenda.
            </p>
          ))}

        {repeticao && itens.length > 0 && (
          <div className="space-y-2 rounded-xl bg-blue-50/60 p-4 ring-1 ring-blue-200">
            <p className="flex items-center gap-2 font-semibold text-slate-900">
              <Repeat aria-hidden className="h-4 w-4 text-blue-600" /> Repetição: {REPETICOES.find((r) => r.valor === repeticao)?.rotulo.toLowerCase()}
            </p>
            {outrasDatas.length === 0 ? (
              <p className="text-sm text-slate-600">Escolha uma data final depois do primeiro dia.</p>
            ) : listaRep === null ? (
              <p className="text-sm text-slate-500">Conferindo as {outrasDatas.length} datas...</p>
            ) : (
              <>
                <p className="text-sm text-slate-700">
                  Além de {dataCurta(data)}, vai marcar {escolhidas.length} {escolhidas.length === 1 ? "data" : "datas"}
                  {comProblema.length > 0 && ` (${comProblema.length} com aviso: você escolhe abaixo)`}.
                </p>
                <ul className="divide-y divide-blue-100 text-sm">
                  {listaRep.map((x) => (
                    <li key={x.data} className="py-1.5">
                      {x.avisos.length === 0 ? (
                        <span className="flex items-center gap-2 text-slate-800">
                          <Check aria-hidden className="h-4 w-4 text-emerald-700" /> {nomeDiaSemana(x.data)} {dataCurta(x.data)} · livre
                        </span>
                      ) : (
                        <label className="flex items-start gap-2 text-amber-900">
                          <input
                            type="checkbox"
                            checked={mesmoAssimEm.includes(x.data)}
                            onChange={(e) =>
                              setMesmoAssimEm((l) => (e.target.checked ? [...l, x.data] : l.filter((d) => d !== x.data)))
                            }
                            className="mt-0.5 h-4 w-4 accent-blue-600"
                          />
                          <span>
                            <span className="font-medium">
                              {nomeDiaSemana(x.data)} {dataCurta(x.data)} · marcar mesmo assim
                            </span>
                            <span className="block text-xs">{x.avisos.join(" ")}</span>
                          </span>
                        </label>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        <div className="flex justify-between gap-3">
          <Link href={`/agenda?data=${data}`} onClick={limpar} className={botaoSecundario}>
            Cancelar
          </Link>
          <button
            type="button"
            disabled={enviando || !cliente || !completas || avisos === null || (Boolean(repeticao) && listaRep === null)}
            onClick={() => confirmar()}
            className={botaoPrincipal}
          >
            {enviando ? "Marcando..." : repeticao && escolhidas.length > 0 ? `Marcar ${escolhidas.length + 1} horários` : "Marcar horário"}
          </button>
        </div>
        {(!cliente || !completas) && (
          <p className="text-right text-xs text-slate-500">
            {!cliente ? "Escolha a cliente" : "Escolha o serviço e o profissional de cada linha"} para marcar.
          </p>
        )}
      </section>

      <dialog
        ref={janela}
        aria-labelledby="titulo-aviso-marcacao"
        className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-2xl p-0 shadow-xl backdrop:bg-slate-900/50"
      >
        <div className="space-y-4 p-5">
          <h2 id="titulo-aviso-marcacao" className="flex items-center gap-2 text-lg font-semibold text-amber-900">
            <TriangleAlert aria-hidden className="h-5 w-5 text-amber-600" />
            {avisos?.some((a) => a.startsWith("Já existe cliente")) ? "Já existe cliente neste horário" : "Atenção antes de marcar"}
          </h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-800">
            {(avisos ?? []).map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p className="font-medium text-slate-900">Deseja marcar mesmo assim?</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => janela.current?.close()} className={botaoSecundario}>
              Não, voltar
            </button>
            <button
              type="button"
              disabled={enviando}
              onClick={() => {
                setCiente(true);
                confirmar(true);
              }}
              className={botaoPrincipal}
            >
              Sim, marcar mesmo assim
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

/** Cadastro rápido de serviço sem sair da marcação (só o gestor). */
function NovoServico({
  categorias,
  aoCriar,
  aoCancelar,
}: {
  categorias: Categoria[];
  aoCriar: (s: Servico, novaCategoria: Categoria | null) => void;
  aoCancelar: () => void;
}) {
  const [form, setForm] = useState({ nome: "", categoriaId: categorias[0]?.id ?? "", novaCategoria: "", duracao: 30, preco: "" });
  const [erro, setErro] = useState("");
  const [salvando, iniciar] = useTransition();

  return (
    <div className="space-y-3 rounded-xl p-4 ring-1 ring-blue-200">
      <p className="font-semibold text-slate-900">Serviço novo</p>
      {erro && <Mensagem tipo="erro">{erro}</Mensagem>}
      <input autoFocus value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Nome do serviço" className={campo} />
      <select value={form.categoriaId} onChange={(e) => setForm({ ...form, categoriaId: e.target.value })} className={campo}>
        {categorias.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
        <option value="">Nova categoria...</option>
      </select>
      {!form.categoriaId && (
        <input value={form.novaCategoria} onChange={(e) => setForm({ ...form, novaCategoria: e.target.value })} placeholder="Nome da nova categoria" className={campo} />
      )}
      <div className="grid grid-cols-2 gap-3">
        <input
          type="number"
          min={5}
          max={720}
          step={5}
          value={form.duracao}
          onChange={(e) => setForm({ ...form, duracao: Number(e.target.value) })}
          aria-label="Duração em minutos"
          className={campo}
        />
        <input value={form.preco} onChange={(e) => setForm({ ...form, preco: e.target.value })} placeholder="Preço (ex.: 80,00)" inputMode="decimal" className={campo} />
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={aoCancelar} className={botaoSecundario}>
          Cancelar
        </button>
        <button
          type="button"
          disabled={salvando}
          className={botaoPrincipal}
          onClick={() =>
            iniciar(async () => {
              const r = await cadastrarServicoRapido(form);
              if (!r.ok) return setErro(r.erro);
              aoCriar(
                {
                  id: r.dados.id,
                  categoria_id: r.dados.categoriaId,
                  nome: r.dados.nome,
                  duracao_min: r.dados.duracao,
                  preco_centavos: r.dados.precoCentavos,
                  ativo: true,
                },
                r.dados.categoriaNome ? { id: r.dados.categoriaId, nome: r.dados.categoriaNome, ativo: true } : null,
              );
            })
          }
        >
          {salvando ? "Salvando..." : "Cadastrar serviço"}
        </button>
      </div>
    </div>
  );
}
