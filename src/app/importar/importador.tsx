"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Mensagem } from "@/components/ui";
import { formatarDuracao, formatarReais } from "@/lib/dinheiro";
import {
  CAMPOS,
  CATEGORIA_PADRAO,
  type Celula,
  type ClienteImportado,
  type Escolha,
  type HistoricoImportado,
  lerCsv,
  lerPlanilha,
  NOME_CAMPO,
  OBRIGATORIOS,
  type ResultadoLeitura,
  type ProdutoImportado,
  type ServicoImportado,
  type TipoImportacao,
} from "@/lib/importacao";
import { formatarTelefone } from "@/lib/telefone-data";
import { desfazerImportacaoHistorico, importar, importarHistorico, terminarImportacaoHistorico, type ResultadoImportacao } from "./acoes";

const TAMANHO_MAXIMO = 3 * 1024 * 1024; // 3 MB
const TAMANHO_MAXIMO_HISTORICO = 10 * 1024 * 1024; // 10 MB (histórico de anos)
const PARTE = 1000; // linhas do histórico gravadas por vez

const MODELOS: Record<TipoImportacao, string> = {
  clientes: "Nome;Telefone;Nascimento;Observações\nMaria Exemplo;(11) 98765-4321;10/05/1990;Prefere manhã\n",
  servicos: "Serviço;Categoria;Duração;Preço\nCorte feminino;Cabelo;45;80,00\nManicure;Unhas;30;25,00\n",
  produtos: "Produto;Categoria;Marca;Preço de venda;Custo\nShampoo 300ml;Cabelo;Marca Exemplo;45,00;20,00\nEsmalte;Unhas;;12,00;\n",
  historico: "Data;Cliente;Telefone;Serviço;Profissional;Valor\n10/05/2024;Maria Exemplo;(11) 98765-4321;Corte feminino;Ana;80,00\n10/05/2024;Maria Exemplo;(11) 98765-4321;Escova;Ana;50,00\n",
};

const NOME_TIPO: Record<TipoImportacao, { botao: string; lista: string; tela: string }> = {
  clientes: { botao: "Clientes", lista: "clientes", tela: "/clientes" },
  servicos: { botao: "Serviços", lista: "serviços", tela: "/servicos" },
  produtos: { botao: "Produtos", lista: "produtos", tela: "/produtos" },
  historico: { botao: "Histórico de atendimentos", lista: "clientes", tela: "/clientes" },
};

type Leitura =
  | ResultadoLeitura<ClienteImportado>
  | ResultadoLeitura<ServicoImportado>
  | ResultadoLeitura<ProdutoImportado>
  | ResultadoLeitura<HistoricoImportado>;

/** Andamento da gravação do histórico (em partes). */
type Andamento = { lote: string; proxima: number; inseridas: number; repetidas: number; clientesNovas: number; erro?: string; terminou?: boolean; desfeito?: number };

export default function Importador({ hoje, tipoInicial = "clientes" }: { hoje: string; tipoInicial?: TipoImportacao }) {
  const [tipo, setTipo] = useState<TipoImportacao>(tipoInicial);
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [linhas, setLinhas] = useState<Celula[][] | null>(null);
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [erroArquivo, setErroArquivo] = useState("");
  const [resultado, setResultado] = useState<ResultadoImportacao | null>(null);
  const [andamento, setAndamento] = useState<Andamento | null>(null);
  const [importando, iniciar] = useTransition();

  function recomecar(novoTipo = tipo) {
    setTipo(novoTipo);
    setLeitura(null);
    setLinhas(null);
    setNomeArquivo("");
    setErroArquivo("");
    setResultado(null);
    setAndamento(null);
  }

  function ler(dados: Celula[][], escolha?: Escolha) {
    setLeitura(
      tipo === "clientes"
        ? lerPlanilha(dados, "clientes", hoje, escolha)
        : tipo === "servicos"
          ? lerPlanilha(dados, "servicos", hoje, escolha)
          : tipo === "historico"
            ? lerPlanilha(dados, "historico", hoje, escolha)
            : lerPlanilha(dados, "produtos", hoje, escolha),
    );
  }

  async function aoEscolherArquivo(arquivo: File | undefined) {
    setLeitura(null);
    setLinhas(null);
    setResultado(null);
    setErroArquivo("");
    if (!arquivo) return;
    setNomeArquivo(arquivo.name);
    const maximo = tipo === "historico" ? TAMANHO_MAXIMO_HISTORICO : TAMANHO_MAXIMO;
    if (arquivo.size > maximo) return setErroArquivo(`Arquivo grande demais (máximo ${maximo / 1024 / 1024} MB).`);

    try {
      let linhas: Celula[][];
      if (/\.csv$/i.test(arquivo.name)) {
        linhas = lerCsv(await arquivo.text());
      } else if (/\.xlsx$/i.test(arquivo.name)) {
        const { readSheet } = await import("read-excel-file/browser");
        linhas = (await readSheet(arquivo)) as Celula[][];
      } else {
        return setErroArquivo("Use um arquivo do Excel (.xlsx) ou .csv. Arquivos .xls antigos: abra no Excel e salve como .xlsx.");
      }
      setLinhas(linhas);
      ler(linhas);
    } catch {
      setErroArquivo("Não foi possível ler este arquivo. Confira se ele abre no Excel e tente de novo.");
    }
  }

  function baixarModelo() {
    const blob = new Blob(["﻿" + MODELOS[tipo]], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `modelo-${tipo}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function confirmar() {
    if (!leitura) return;
    if (tipo === "historico") return gravarHistorico(leitura.validas as HistoricoImportado[], andamento);
    iniciar(async () => setResultado(await importar(tipo, leitura.validas as ClienteImportado[])));
  }

  /** Grava o histórico em partes. Se uma parte falhar, "Tentar de novo" continua dela (nada se repete). */
  function gravarHistorico(validas: HistoricoImportado[], anterior: Andamento | null) {
    const sem = validas.map(({ data, cliente, telefone, servico, profissional, valor_centavos }) => ({ data, cliente, telefone, servico, profissional, valor_centavos }));
    let atual: Andamento = anterior && !anterior.terminou ? { ...anterior, erro: undefined } : { lote: crypto.randomUUID(), proxima: 0, inseridas: 0, repetidas: 0, clientesNovas: 0 };
    setAndamento(atual);
    iniciar(async () => {
      while (atual.proxima < sem.length) {
        const r = await importarHistorico(sem.slice(atual.proxima, atual.proxima + PARTE), atual.lote);
        if (!r.ok) {
          atual = { ...atual, erro: r.erro };
          setAndamento(atual);
          return;
        }
        atual = {
          ...atual,
          proxima: atual.proxima + PARTE,
          inseridas: atual.inseridas + r.inseridas,
          repetidas: atual.repetidas + r.repetidas,
          clientesNovas: atual.clientesNovas + r.clientesNovas,
        };
        setAndamento(atual);
      }
      await terminarImportacaoHistorico();
      setAndamento({ ...atual, terminou: true });
    });
  }

  function desfazer() {
    if (!andamento) return;
    iniciar(async () => {
      const r = await desfazerImportacaoHistorico(andamento.lote);
      if (!r.ok) return setAndamento({ ...andamento, erro: r.erro });
      setAndamento({ ...andamento, desfeito: r.apagadas, erro: undefined });
    });
  }

  const cartao = "rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200";

  if (tipo === "historico" && andamento?.terminou) {
    return (
      <section className={`${cartao} space-y-4`}>
        {andamento.desfeito !== undefined ? (
          <Mensagem tipo="aviso">Importação desfeita: {andamento.desfeito} atendimento(s) apagado(s) do histórico.</Mensagem>
        ) : (
          <Mensagem tipo="aviso">
            {andamento.inseridas} atendimento(s) antigo(s) importado(s).
            {andamento.repetidas > 0 && ` ${andamento.repetidas} já tinham vindo antes e foram pulados.`}
            {andamento.clientesNovas > 0 && ` ${andamento.clientesNovas} cliente(s) nova(s) cadastrada(s).`} O histórico aparece na ficha de cada cliente.
          </Mensagem>
        )}
        {andamento.erro && <Mensagem tipo="erro">{andamento.erro}</Mensagem>}
        <div className="flex flex-wrap gap-3">
          <Link href="/clientes" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            Ver clientes
          </Link>
          <button type="button" onClick={() => recomecar()} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
            Importar outra planilha
          </button>
          {andamento.desfeito === undefined && andamento.inseridas > 0 && (
            <button
              type="button"
              disabled={importando}
              onClick={desfazer}
              className="rounded-lg px-4 py-2 text-sm font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-50 disabled:opacity-50"
            >
              {importando ? "Desfazendo..." : "Desfazer esta importação"}
            </button>
          )}
        </div>
        {andamento.desfeito === undefined && andamento.clientesNovas > 0 && (
          <p className="text-xs text-slate-500">Se desfizer, as clientes novas continuam cadastradas (só o histórico sai).</p>
        )}
      </section>
    );
  }

  if (resultado?.mensagem) {
    return (
      <section className={`${cartao} space-y-4`}>
        <Mensagem tipo="aviso">{resultado.mensagem}</Mensagem>
        <div className="flex flex-wrap gap-3">
          <Link href={NOME_TIPO[tipo].tela} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            Ver {NOME_TIPO[tipo].lista}
          </Link>
          <button type="button" onClick={() => recomecar()} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
            Importar outra planilha
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className={`${cartao} space-y-5`}>
        <fieldset>
          <legend className="text-sm font-medium text-slate-700">O que você vai importar?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(["clientes", "servicos", "produtos", "historico"] as const).map((t) => (
              <label
                key={t}
                className={`cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold ring-1 ${
                  tipo === t ? "bg-blue-600 text-white ring-blue-600" : "text-slate-700 ring-slate-300 hover:bg-slate-50"
                }`}
              >
                <input type="radio" name="tipo" value={t} checked={tipo === t} onChange={() => recomecar(t)} className="sr-only" />
                {NOME_TIPO[t].botao}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="text-sm text-slate-600">
          {tipo === "historico" ? (
            <div className="space-y-1">
              <p>
                Traga os atendimentos do sistema anterior, <strong>só para consulta</strong>: aparecem na ficha de cada cliente e contam em
                &ldquo;Clientes que sumiram&rdquo;. Não entram no caixa, nas comissões nem nos relatórios.
              </p>
              <p>
                A planilha precisa das colunas <strong>Data</strong>, <strong>Cliente</strong> e <strong>Serviço</strong>. Opcionais: Telefone,
                Profissional e Valor. Uma linha por serviço.
              </p>
              <p>
                A cliente é achada pelo telefone (ou, sem telefone, pelo nome). Quem não estiver cadastrada é cadastrada com nome e
                telefone.
              </p>
            </div>
          ) : tipo === "clientes" ? (
            <p>A planilha precisa de uma coluna <strong>Nome</strong>. Opcionais: Telefone (ou Celular/WhatsApp), Nascimento e Observações.</p>
          ) : tipo === "produtos" ? (
            <p>
              A planilha precisa das colunas <strong>Produto</strong> (ou Nome) e <strong>Preço de venda</strong>. Opcionais: Custo (ou
              Valor de compra), que ajuda a ver o lucro de cada venda, Categoria e Marca.
            </p>
          ) : (
            <p>
              A planilha precisa das colunas <strong>Serviço</strong> (ou Nome), <strong>Duração</strong> (em minutos) e{" "}
              <strong>Preço</strong>. Categoria é opcional: sem ela, os serviços entram na categoria &ldquo;{CATEGORIA_PADRAO}&rdquo;, e dá
              para trocar na prévia e mudar depois.
            </p>
          )}
          <button type="button" onClick={baixarModelo} className="mt-2 font-semibold text-blue-600 hover:underline">
            Baixar planilha modelo
          </button>
        </div>

        <label className="block">
          <span className="text-sm font-medium text-slate-700">Arquivo (.xlsx ou .csv)</span>
          <input
            key={tipo}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => aoEscolherArquivo(e.target.files?.[0])}
            className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-4 file:py-2 file:font-semibold file:text-slate-800 hover:file:bg-slate-200"
          />
          <span className="mt-1 block text-xs text-slate-500">
            O arquivo é lido aqui no seu navegador e não fica guardado. Só as linhas que você confirmar são gravadas.
          </span>
        </label>
        {erroArquivo && <Mensagem tipo="erro">{erroArquivo}</Mensagem>}
      </section>

      {leitura && (
        <section className={`${cartao} space-y-4`}>
          <h2 className="font-semibold text-slate-900">Prévia de {nomeArquivo}</h2>

          {linhas && (
            <EscolherColunas
              key={`${leitura.linhaTitulos}-${JSON.stringify(leitura.indices)}`}
              tipo={tipo}
              linhas={linhas}
              leitura={leitura}
              aberto={leitura.faltando.length > 0}
              aoAplicar={(escolha) => ler(linhas, escolha)}
            />
          )}

          {leitura.faltando.length > 0 ? null : (
            <>
              <p className="text-sm text-slate-700">
                Colunas usadas:{" "}
                {Object.entries(leitura.colunas)
                  .map(([campo, titulo]) => `${NOME_CAMPO[campo]} ← "${titulo}"`)
                  .join(" · ")}
              </p>
              <p className="text-sm">
                <strong className="text-emerald-800">{leitura.validas.length} linha(s) prontas</strong>
                {leitura.erros.length > 0 && <strong className="ml-2 text-red-700">· {leitura.erros.length} com problema</strong>}
              </p>

              {leitura.validas.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-slate-500">
                      <tr>
                        <th className="py-1 pr-3">Linha</th>
                        {tipo === "historico" ? (
                          <>
                            <th className="py-1 pr-3">Data</th>
                            <th className="py-1 pr-3">Cliente</th>
                            <th className="py-1 pr-3">Serviço</th>
                            <th className="py-1 pr-3">Profissional</th>
                            <th className="py-1 pr-3">Valor</th>
                          </>
                        ) : (
                          <th className="py-1 pr-3">Nome</th>
                        )}
                        {tipo === "historico" ? null : tipo === "clientes" ? (
                          <>
                            <th className="py-1 pr-3">Telefone</th>
                            <th className="py-1 pr-3">Nascimento</th>
                          </>
                        ) : tipo === "produtos" ? (
                          <>
                            <th className="py-1 pr-3">Categoria</th>
                            <th className="py-1 pr-3">Marca</th>
                            <th className="py-1 pr-3">Preço de venda</th>
                            <th className="py-1 pr-3">Custo</th>
                          </>
                        ) : (
                          <>
                            <th className="py-1 pr-3">Categoria</th>
                            <th className="py-1 pr-3">Duração</th>
                            <th className="py-1 pr-3">Preço</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {leitura.validas.slice(0, 10).map((v) => (
                        <tr key={v.linha}>
                          <td className="py-1.5 pr-3 text-slate-500">{v.linha}</td>
                          {"servico" in v ? (
                            <>
                              <td className="py-1.5 pr-3">{v.data.split("-").reverse().join("/")}</td>
                              <td className="py-1.5 pr-3">{v.cliente}</td>
                              <td className="py-1.5 pr-3">{v.servico}</td>
                              <td className="py-1.5 pr-3">{v.profissional ?? "—"}</td>
                              <td className="py-1.5 pr-3">{v.valor_centavos === null ? "—" : formatarReais(v.valor_centavos)}</td>
                            </>
                          ) : (
                            <td className="py-1.5 pr-3">{v.nome}</td>
                          )}
                          {"servico" in v ? null : "telefone" in v ? (
                            <>
                              <td className="py-1.5 pr-3">{formatarTelefone(v.telefone)}</td>
                              <td className="py-1.5 pr-3">{v.nascimento?.split("-").reverse().join("/")}</td>
                            </>
                          ) : "custo_centavos" in v ? (
                            <>
                              <td className="py-1.5 pr-3">{v.categoria ?? "—"}</td>
                              <td className="py-1.5 pr-3">{v.marca ?? "—"}</td>
                              <td className="py-1.5 pr-3">{formatarReais(v.preco_centavos)}</td>
                              <td className="py-1.5 pr-3">{v.custo_centavos === null ? "—" : formatarReais(v.custo_centavos)}</td>
                            </>
                          ) : (
                            <>
                              <td className="py-1.5 pr-3">{v.categoria}</td>
                              <td className="py-1.5 pr-3">{formatarDuracao(v.duracao_min)}</td>
                              <td className="py-1.5 pr-3">{formatarReais(v.preco_centavos)}</td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {leitura.validas.length > 10 && (
                    <p className="mt-1 text-xs text-slate-500">Mostrando 10 de {leitura.validas.length}.</p>
                  )}
                </div>
              )}

              {leitura.erros.length > 0 && (
                <details className="rounded-lg bg-red-50 p-3 text-sm text-red-900 ring-1 ring-red-200">
                  <summary className="cursor-pointer font-medium">Ver linhas com problema (não serão importadas)</summary>
                  <ul className="mt-2 space-y-0.5">
                    {leitura.erros.slice(0, 100).map((e) => (
                      <li key={`${e.linha}-${e.motivo}`}>
                        Linha {e.linha}: {e.motivo}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {resultado?.erro && <Mensagem tipo="erro">{resultado.erro}</Mensagem>}
              {tipo === "historico" && andamento && !andamento.terminou && (
                <div className="space-y-2">
                  <p className="text-sm text-slate-700">
                    Gravando: {Math.min(andamento.proxima, leitura.validas.length)} de {leitura.validas.length} linha(s)...
                  </p>
                  {andamento.erro && <Mensagem tipo="erro">{andamento.erro}</Mensagem>}
                </div>
              )}

              {leitura.validas.length > 0 && (
                <button
                  type="button"
                  onClick={confirmar}
                  disabled={importando}
                  className="w-full rounded-lg bg-blue-600 px-4 py-3 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {importando
                    ? "Importando..."
                    : andamento?.erro
                      ? "Tentar de novo (continua de onde parou)"
                      : `Importar ${leitura.validas.length} linha(s)`}
                </button>
              )}
              <p className="text-xs text-slate-500">
                {tipo === "historico"
                  ? "Atendimentos que já vieram numa importação anterior são pulados (importar de novo não duplica). Dá para desfazer a importação no final."
                  : tipo === "clientes"
                  ? "Clientes com o mesmo telefone (ou, sem telefone, o mesmo nome) de alguém já cadastrado são puladas."
                  : tipo === "produtos"
                    ? "Produtos com o mesmo nome de um já cadastrado são pulados."
                    : "Serviços com o mesmo nome de um já cadastrado são pulados. Categorias que não existem são criadas."}
              </p>
            </>
          )}
        </section>
      )}
    </div>
  );
}

/** Primeiras células de uma linha, para reconhecer na lista ("Nome · Celular · ..."). */
function resumoLinha(linha: Celula[] = []) {
  const partes = linha.map((c) => (c instanceof Date ? "" : String(c ?? "").trim())).filter(Boolean);
  const t = partes.slice(0, 4).join(" · ");
  return t.length > 60 ? `${t.slice(0, 57)}...` : t || "(vazia)";
}

const letraColuna = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

/**
 * Escolher na tela em que linha estão os títulos e qual coluna é cada informação.
 * Abre sozinho quando o sistema não reconhece as colunas (planilhas de outros sistemas).
 */
function EscolherColunas({
  tipo,
  linhas,
  leitura,
  aberto,
  aoAplicar,
}: {
  tipo: TipoImportacao;
  linhas: Celula[][];
  leitura: Leitura;
  aberto: boolean;
  aoAplicar: (escolha: Escolha) => void;
}) {
  const [linhaTitulos, setLinhaTitulos] = useState(leitura.linhaTitulos);
  const [colunas, setColunas] = useState<Record<string, number>>(leitura.indices);
  const titulos = (linhas[linhaTitulos] ?? []).map((c) => (c instanceof Date ? "" : String(c ?? "").trim()));
  const largura = Math.max(titulos.length, ...linhas.slice(linhaTitulos + 1, linhaTitulos + 6).map((l) => l.length), 1);
  const obrigatorios = OBRIGATORIOS[tipo];
  const [categoriaPadrao, setCategoriaPadrao] = useState(CATEGORIA_PADRAO);
  const pronto = obrigatorios.every((c) => colunas[c] !== undefined);
  const campo = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";

  return (
    <details open={aberto} className={`rounded-lg p-4 text-sm ring-1 ${aberto ? "bg-amber-50 ring-amber-200" : "bg-slate-50 ring-slate-200"}`}>
      <summary className="cursor-pointer font-semibold text-slate-800">
        {aberto ? "Não reconheci todas as colunas. Escolha abaixo qual é cada uma:" : "Ajustar colunas"}
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="font-medium text-slate-700">Em que linha estão os títulos das colunas?</span>
          <select
            className={campo}
            value={linhaTitulos}
            onChange={(e) => {
              setLinhaTitulos(Number(e.target.value));
              setColunas({});
            }}
          >
            {linhas.slice(0, 10).map((l, i) => (
              <option key={i} value={i}>
                Linha {i + 1}: {resumoLinha(l)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {CAMPOS[tipo].map((c) => (
            <label key={c} className="block">
              <span className="font-medium text-slate-700">
                {NOME_CAMPO[c]}
                {obrigatorios.includes(c) ? " (obrigatório)" : ""}
              </span>
              <select
                className={campo}
                value={colunas[c] ?? ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setColunas((atual) => {
                    const novo = { ...atual };
                    if (v === "") delete novo[c];
                    else novo[c] = Number(v);
                    return novo;
                  });
                }}
              >
                <option value="">— a planilha não tem —</option>
                {Array.from({ length: largura }, (_, i) => (
                  <option key={i} value={i}>
                    Coluna {letraColuna(i)}
                    {titulos[i] ? `: ${titulos[i]}` : ""}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {tipo === "servicos" && colunas.categoria === undefined && (
          <label className="block">
            <span className="font-medium text-slate-700">A planilha não tem categoria. Em qual categoria colocar os serviços?</span>
            <input className={campo} value={categoriaPadrao} maxLength={60} onChange={(e) => setCategoriaPadrao(e.target.value)} />
          </label>
        )}
        <button
          type="button"
          disabled={!pronto}
          onClick={() => aoAplicar({ linhaTitulos, colunas, categoriaPadrao })}
          className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          Ler de novo com estas colunas
        </button>
        {!pronto && <p className="text-xs text-slate-600">Escolha pelo menos: {obrigatorios.map((c) => NOME_CAMPO[c]).join(", ")}.</p>}
      </div>
    </details>
  );
}
