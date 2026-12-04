/**
 * "Lançar no dia" (decisões da dona, 04/12/2026): o pagamento conta no dia escolhido (até 31 dias para trás)
 * no relatório, no caixa e nas comissões. A hora real do registro continua guardada.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, comoServidor, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", recepcaoA = "", salaoA = "", ana = "", corte = "", cliente = "";
let hoje = "", ontem = "";
const pagar = "select public.registrar_pagamento($1, $2, $3, 1, $4, $5) as r";
const somarDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

async function novaComanda(valor = 10000) {
  await como(recepcaoA);
  const id = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cliente])).rows[0].id as string;
  await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, $4, 0)", [id, corte, ana, valor]);
  return id;
}

async function relatorio(dia: string) {
  await como(donoA);
  return (await db.query("select public.relatorio_periodo($1, $2, $2) as r", [salaoA, dia])).rows[0].r;
}

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  recepcaoA = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await comoAdmin();
  hoje = (await db.query("select (now() at time zone 'America/Sao_Paulo')::date::text as d")).rows[0].d;
  ontem = somarDias(hoje, -1);
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Ana', 'profissional') returning id", [salaoA])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 45, 10000) returning id", [salaoA, cat])).rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Maria Fictícia') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Lançar no dia", () => {
  it("sem escolher, conta hoje (como antes)", async () => {
    const id = await novaComanda(5000);
    await db.query(pagar, [id, "pix", 5000, null, null]);
    await comoAdmin();
    const p = (await db.query("select data_lancamento::text as d from public.pagamentos where comanda_id = $1", [id])).rows[0];
    const c = (await db.query("select data_lancamento::text as d from public.comandas where id = $1", [id])).rows[0];
    expect([p.d, c.d]).toEqual([hoje, hoje]);
  });

  it("lançado ontem: entra no relatório e no caixa de ontem, não no de hoje", async () => {
    const id = await novaComanda(10000);
    await db.query(pagar, [id, "dinheiro", 10000, null, ontem]);
    const rOntem = await relatorio(ontem);
    expect(Number(rOntem.resultado.entradas)).toBe(10000);
    expect(Number(rOntem.comandas_fechadas)).toBe(1);
    expect(rOntem.por_profissional[0]).toMatchObject({ nome: "Ana" });
    const rHoje = await relatorio(hoje);
    expect(Number(rHoje.resultado.entradas)).toBe(5000); // só a do teste anterior
    await comoAdmin();
    const caixaOntem = (await db.query("select privado.numeros_caixa($1, $2::date) as n", [salaoA, ontem])).rows[0].n;
    const caixaHoje = (await db.query("select privado.numeros_caixa($1, $2::date) as n", [salaoA, hoje])).rows[0].n;
    expect(Number(caixaOntem.dinheiro_recebido)).toBe(10000);
    expect(Number(caixaHoje.dinheiro_recebido)).toBe(0);
    // A hora real do registro continua guardada (hoje).
    const real = (await db.query("select (criado_em at time zone 'America/Sao_Paulo')::date::text as d from public.pagamentos where comanda_id = $1", [id])).rows[0].d;
    expect(real).toBe(hoje);
  });

  it("a comissão de comanda lançada ontem conta ontem", async () => {
    const id = await novaComanda(8000);
    await db.query(pagar, [id, "pix", 8000, null, ontem]);
    await comoAdmin();
    const f = (await db.query("select fechada_em::text as f from public.comandas where id = $1", [id])).rows[0].f;
    const item = (await db.query("select id from public.comanda_itens where comanda_id = $1", [id])).rows[0].id;
    await comoServidor();
    await db.query("select public.gravar_comissoes($1, $2, $3, '[]', $4)", [
      id,
      f,
      JSON.stringify([{ item_id: item, snapshot: { v: 1 } }]),
      JSON.stringify([{ item_id: item, profissional_id: ana, papel: "profissional", valor_centavos: 4000 }]),
    ]);
    await comoAdmin();
    const d = (await db.query("select (criado_em at time zone 'America/Sao_Paulo')::date::text as d from public.comissoes where comanda_id = $1", [id])).rows[0].d;
    expect(d).toBe(ontem);
  });

  it("até 31 dias para trás; nunca no futuro", async () => {
    const id = await novaComanda(3000);
    await deveFalhar(pagar, [id, "pix", 1000, null, somarDias(hoje, 1)]);
    await deveFalhar(pagar, [id, "pix", 1000, null, somarDias(hoje, -32)]);
    await db.query(pagar, [id, "pix", 3000, null, somarDias(hoje, -31)]);
  });

  it("reabrir apaga o dia; ao fechar de novo, vale o novo dia escolhido", async () => {
    const id = await novaComanda(2000);
    await db.query(pagar, [id, "pix", 2000, null, ontem]);
    await db.query("select public.reabrir_comanda($1, 'faltou item')", [id]);
    await comoAdmin();
    expect((await db.query("select data_lancamento from public.comandas where id = $1", [id])).rows[0].data_lancamento).toBeNull();
    await como(recepcaoA);
    await db.query("select public.fechar_comanda($1, $2)", [id, hoje]);
    await comoAdmin();
    expect((await db.query("select data_lancamento::text as d from public.comandas where id = $1", [id])).rows[0].d).toBe(hoje);
  });

  it("o histórico guarda o dia escolhido", async () => {
    await comoAdmin();
    const n = (
      await db.query(
        "select count(*)::int as n from public.audit_log where salao_id = $1 and entidade = 'pagamentos' and acao = 'insert' and depois->>'data_lancamento' = $2",
        [salaoA, ontem],
      )
    ).rows[0].n;
    expect(n).toBeGreaterThan(0);
  });
});
