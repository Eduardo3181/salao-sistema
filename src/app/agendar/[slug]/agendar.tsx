"use client";

import { Check, ChevronLeft, CircleCheck, Clock, Copy, Search, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { remarcarHorario } from "@/app/meu-horario/[token]/acoes";
import { CaixaRobo } from "@/components/caixa-robo";
import { buscarHorarios, confirmarPedido } from "./acoes";

type Etapa = "servicos" | "profissional" | "horario" | "resumo" | "feito";

const cartao = "rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200";
const campo =
  "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";
const botaoPrincipal = "w-full rounded-xl bg-blue-600 px-5 py-3.5 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
const semAcento = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const dataExtenso = (d: string) => `${nomeDiaSemana(d)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;

export default function Agendar(p: {
  slug: string;
  servicos: ServicoLink[];
  profissionais: ProfissionalLink[];
  mostrarPreco: boolean;
  agruparCategoria: boolean;
  hoje: string;
  janelaDias: number;
  cancelamentoH: number;
  nomeSalao: string;
  /** Remarcar pelo link pessoal: mesmos serviços, começa pela escolha da profissional e não pede os dados de novo. */
  remarcar?: { token: string; servicos: string[] };
  /** Chave da caixinha anti-robô (Cloudflare Turnstile); nula = desligada. */
  chaveRobo?: string | null;
}) {
  const router = useRouter();
  const [etapa, setEtapa] = useState<Etapa>(p.remarcar ? "profissional" : "servicos");
  const [carrinho, setCarrinho] = useState<string[]>(p.remarcar?.servicos ?? []);
  const [profId, setProfId] = useState<string | null>(null); // null = qualquer um disponível
  const [dia, setDia] = useState(p.hoje);
  const [horarios, setHorarios] = useState<HorarioLivre[] | null>(null);
  const [erro, setErro] = useState("");
  const [escolhido, setEscolhido] = useState<HorarioLivre | null>(null);
  const [buscando, iniciar] = useTransition();
  const [enviando, enviar] = useTransition();
  const [abertoEm] = useState(() => Date.now());
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [aceite, setAceite] = useState(false);
  const [site, setSite] = useState("");
  const [erroPedido, setErroPedido] = useState("");
  const [pendente, setPendente] = useState(false);
  const [token, setToken] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [busca, setBusca] = useState("");
  const [robo, setRobo] = useState("");
  const [roboVersao, setRoboVersao] = useState(0);
  const linkPessoal = token && typeof window !== "undefined" ? `${window.location.origin}/meu-horario/${token}` : "";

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

  // Lupa (pedido da dona, 13/12/2026): filtra pelo nome do serviço ou da categoria, sem ligar para acento.
  const termo = semAcento(busca.trim());
  const filtrados = termo ? p.servicos.filter((s) => semAcento(`${s.nome} ${s.categoria}`).includes(termo)) : p.servicos;
  const grupos = p.agruparCategoria
    ? [...new Set(filtrados.map((s) => s.categoria))].map((cat) => ({ cat, lista: filtrados.filter((s) => s.categoria === cat) }))
    : [{ cat: "", lista: filtrados }];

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
        <label className="relative block">
          <span className="sr-only">Buscar serviço</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            enterKeyHint="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar serviço"
            autoComplete="off"
            className="block w-full rounded-xl border border-slate-300 bg-white py-3 pl-10 pr-10 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
          />
          {busca && (
            <button type="button" onClick={() => setBusca("")} aria-label="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-slate-500 hover:bg-slate-100">
              <X aria-hidden className="h-4 w-4" />
            </button>
          )}
        </label>
        {filtrados.length === 0 && <p className="rounded-2xl bg-white p-4 text-center text-sm text-slate-600 ring-1 ring-slate-200">Nenhum serviço encontrado com esse nome.</p>}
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
        {p.remarcar ? (
          <Link href={`/meu-horario/${p.remarcar.token}`} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:underline">
            <ChevronLeft aria-hidden className="h-4 w-4" /> Voltar
          </Link>
        ) : (
          voltar("servicos")
        )}
        {p.remarcar && <p className="text-sm font-medium text-blue-700">Remarcar horário</p>}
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

  // 5. Pedido feito
  if (etapa === "feito")
    return (
      <section className={`${cartao} space-y-3 text-center`}>
        <CircleCheck aria-hidden className="mx-auto h-12 w-12 text-emerald-600" />
        <h1 className="text-xl font-semibold text-slate-900">{pendente ? "Pedido enviado" : "Agendamento feito"}</h1>
        <p className="text-sm text-slate-700">
          {pendente ? `${p.nomeSalao} vai conferir e confirmar o seu horário.` : `Seu horário em ${p.nomeSalao} está marcado.`}
        </p>
        <div className="space-y-1 rounded-xl bg-slate-50 p-3 text-left text-sm text-slate-700">
          {carrinho.map((id) => (
            <p key={id} className="break-words font-medium text-slate-900">
              {p.servicos.find((x) => x.id === id)?.nome}
            </p>
          ))}
          <p>Com {prof?.nome}</p>
          <p>
            {dataExtenso(dia)} às {escolhido && horaBrasilia(escolhido.inicio)}
          </p>
        </div>
        {linkPessoal ? (
          <div className="space-y-2 rounded-xl bg-blue-50 p-3 text-left text-sm text-slate-800 ring-1 ring-blue-200">
            <p className="font-medium text-slate-900">Guarde o seu link pessoal</p>
            <p>
              Por ele você vê o horário e pode desmarcar ou remarcar
              {p.cancelamentoH > 0 ? ` até ${p.cancelamentoH} ${p.cancelamentoH === 1 ? "hora" : "horas"} antes` : ""}. Não compartilhe com outras pessoas.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <a href={linkPessoal} className="flex-1 rounded-xl bg-blue-600 px-4 py-3 text-center font-semibold text-white hover:bg-blue-700">
                Ver meu horário
              </a>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(linkPessoal);
                    setCopiado(true);
                  } catch {
                    setCopiado(false);
                  }
                }}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 font-semibold text-blue-700 ring-1 ring-blue-300 hover:bg-blue-100"
              >
                <Copy aria-hidden className="h-4 w-4" /> {copiado ? "Link copiado" : "Copiar link"}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Tire um print desta tela para guardar.</p>
        )}
      </section>
    );

  // 4. Resumo
  return (
    <div className="space-y-4">
      {voltar("horario")}
      <h1 className="text-xl font-semibold text-slate-900">{p.remarcar ? "Confira a nova data" : "Confira seu pedido"}</h1>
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
      {p.remarcar ? (
        <div className={`${cartao} space-y-3`}>
          {erroPedido && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
              {erroPedido}
            </p>
          )}
          <p className="text-sm text-slate-700">O horário antigo será desmarcado e este ficará no lugar dele.</p>
          <button
            type="button"
            disabled={enviando}
            className={botaoPrincipal}
            onClick={() => {
              const t = p.remarcar?.token;
              if (!escolhido || !t) return;
              enviar(async () => {
                setErroPedido("");
                const r = await remarcarHorario(t, escolhido.prof, escolhido.inicio);
                if (r.ok) {
                  router.push(`/meu-horario/${t}`);
                  router.refresh();
                } else if (r.horarioOcupado) {
                  setEscolhido(null);
                  setErro(r.erro);
                  setEtapa("horario");
                } else setErroPedido(r.erro);
              });
            }}
          >
            {enviando ? "Remarcando..." : "Confirmar nova data"}
          </button>
        </div>
      ) : (
      <form
        className={`${cartao} space-y-4`}
        onSubmit={(e) => {
          e.preventDefault();
          if (!escolhido) return;
          if (p.chaveRobo && !robo) {
            setErroPedido("Espere a verificação \"não sou robô\" terminar (ou marque a caixinha) e tente de novo.");
            return;
          }
          enviar(async () => {
            setErroPedido("");
            const r = await confirmarPedido({
              slug: p.slug,
              servicos: carrinho,
              profissionalId: escolhido.prof,
              inicio: escolhido.inicio,
              nome,
              telefone,
              aceite,
              site,
              abertoEm,
              robo,
            });
            // Cada resposta da caixinha só vale uma vez: se não deu certo, pede uma nova.
            if (!r.ok && p.chaveRobo) {
              setRobo("");
              setRoboVersao((v) => v + 1);
            }
            if (r.ok) {
              setPendente(r.pendente);
              setToken(r.token);
              setEtapa("feito");
            } else if (r.horarioOcupado) {
              setEscolhido(null);
              setErro(r.erro);
              setEtapa("horario");
            } else setErroPedido(r.erro);
          });
        }}
      >
        <h2 className="font-semibold text-slate-900">Seus dados</h2>
        {erroPedido && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">
            {erroPedido}
          </p>
        )}
        <label className="block">
          <span className="text-sm text-slate-700">Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" maxLength={120} required className={campo} />
        </label>
        <label className="block">
          <span className="text-sm text-slate-700">Celular (WhatsApp) com DDD</span>
          <input
            value={telefone}
            onChange={(e) => setTelefone(e.target.value)}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="11 98888-7777"
            maxLength={20}
            required
            className={campo}
          />
        </label>
        {/* Campo escondido contra robôs: pessoas não veem nem preenchem. */}
        <input
          tabIndex={-1}
          aria-hidden="true"
          autoComplete="off"
          value={site}
          onChange={(e) => setSite(e.target.value)}
          name="site"
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
        />
        <label className="flex items-start gap-3">
          <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-blue-600" />
          <span className="text-sm text-slate-700">
            Li e concordo: {p.nomeSalao} usa meu nome e celular só para este agendamento e para falar comigo sobre ele. Posso pedir ao salão para
            apagar meus dados.
          </span>
        </label>
        {p.chaveRobo && <CaixaRobo chave={p.chaveRobo} aoResolver={setRobo} versao={roboVersao} />}
        <button type="submit" disabled={enviando} className={botaoPrincipal}>
          {enviando ? "Enviando..." : "Confirmar agendamento"}
        </button>
        <p className="text-xs text-slate-500">
          {p.cancelamentoH > 0
            ? `Depois de confirmar, você recebe um link para desmarcar ou remarcar até ${p.cancelamentoH} ${p.cancelamentoH === 1 ? "hora" : "horas"} antes.`
            : "Depois de confirmar, você recebe um link para desmarcar ou remarcar."}
        </p>
      </form>
      )}
    </div>
  );
}
