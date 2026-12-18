/**
 * Crédito da cliente (pedido da dona, 17/12/2026, "opção A"):
 * - valor a mais no pagamento vira crédito: entra no caixa do dia, não paga a comanda, vai para a ficha;
 * - na próxima visita, "Crédito da cliente" paga a comanda sem entrar no caixa e desconta do saldo;
 * - remover o pagamento desfaz o lançamento; crédito já usado não sai; lançamento automático só sai pela comanda;
 * - isolamento: outro salão não usa o crédito.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", salaoA = "", salaoB = "";
let ana = "", corte = "", cliente = "";
let hoje = "";
let comanda1 = "", pagamentoCredito = "";

const abrirComCorte = async (cli: string | null) => {
  await como(recepcaoA);
  const id = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cli])).rows[0].id;
  await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [id, corte, ana]);
  return id as string;
};
const caixa = async () => {
  await como(recepcaoA);
  return (await db.query("select public.resumo_caixa($1, $2::date) as r", [salaoA, hoje])).rows[0].r;
};
const saldo = async () => {
  await comoAdmin();
  return Number((await db.query("select privado.credito_disponivel($1) as s", [cliente])).rows[0].s);
};
const situacao = async (id: string) => {
  await comoAdmin();
  return (await db.query("select situacao from public.comandas where id = $1", [id])).rows[0].situacao;
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão Crédito");
  salaoB = await criarSalao(donoB, "Outro Salão Crédito");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await comoAdmin();
  hoje = (await db.query("select privado.hoje_brasilia()::text as d")).rows[0].d;
  ana = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Ana Teste') returning id", [salaoA])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 45, 10000) returning id", [salaoA, cat]))
    .rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Valor a mais vira crédito", () => {
  it("paga R$ 100 da comanda e deixa R$ 30 de crédito no Pix: comanda fecha, caixa recebe R$ 130, ficha ganha R$ 30", async () => {
    const antes = (await caixa()).entradas_por_forma?.pix ?? 0;
    comanda1 = await abrirComCorte(cliente);
    const r = (await db.query("select public.receber_deixando_credito($1, 'pix', 10000, 3000, 1, null) as r", [comanda1])).rows[0].r;
    expect(r).toMatchObject({ fechou: true, credito_centavos: 3000 });
    expect(await situacao(comanda1)).toBe("fechada");
    const cx = await caixa();
    expect(Number(cx.entradas_por_forma.pix) - Number(antes)).toBe(13000);
    expect(Number(cx.creditos_deixados)).toBe(3000);
    expect(await saldo()).toBe(3000);
    await comoAdmin();
    const linhas = (await db.query("select tipo, valor_centavos::int v, pagamento_id is not null as auto from public.clientes_saldo where cliente_id = $1 and removido_em is null", [cliente])).rows;
    expect(linhas).toEqual([{ tipo: "credito", v: 3000, auto: true }]);
    pagamentoCredito = (await db.query("select id from public.pagamentos where comanda_id = $1 and vira_credito", [comanda1])).rows[0].id;
  });

  it("o crédito não conta como pagamento da comanda", async () => {
    await comoAdmin();
    expect(Number((await db.query("select privado.pago_comanda($1) as p", [comanda1])).rows[0].p)).toBe(10000);
  });

  it("só se completar o total, e não em permuta/dívida", async () => {
    const c = await abrirComCorte(cliente);
    expect((await deveFalhar("select public.receber_deixando_credito($1, 'pix', 4000, 500, 1, null)", [c])).message).toMatch(/completar o total/);
    expect((await deveFalhar("select public.receber_deixando_credito($1, 'permuta', 10000, 500, 1, null)", [c])).message).toMatch(/só vira crédito/);
    expect(await situacao(c)).toBe("aberta");
  });
});

describe("Usar o crédito na próxima visita", () => {
  let comanda2 = "", pagamentoUso = "";

  it("paga R$ 30 com o crédito e o resto no dinheiro: crédito não entra no caixa nem no 'Entrou'", async () => {
    comanda2 = await abrirComCorte(cliente);
    const antes = await caixa();
    await db.query("select public.registrar_pagamento($1, 'credito_cliente', 3000, 1, null) as r", [comanda2]);
    await db.query("select public.registrar_pagamento($1, 'dinheiro', 7000, 1, null) as r", [comanda2]);
    expect(await situacao(comanda2)).toBe("fechada");
    const cx = await caixa();
    expect(cx.entradas_por_forma.credito_cliente).toBeUndefined();
    expect(Number(cx.dinheiro_recebido) - Number(antes.dinheiro_recebido)).toBe(7000);
    expect(Number(cx.creditos_usados)).toBe(3000);
    expect(await saldo()).toBe(0);
    await como(donoA);
    const rel = (await db.query("select public.relatorio_periodo($1, $2::date, $2::date) as r", [salaoA, hoje])).rows[0].r;
    expect(rel.por_forma.map((f: { forma: string }) => f.forma)).not.toContain("credito_cliente");
    expect(Number(rel.sem_dinheiro.creditos_usados)).toBe(3000);
    await comoAdmin();
    pagamentoUso = (await db.query("select id from public.pagamentos where comanda_id = $1 and forma = 'credito_cliente'", [comanda2])).rows[0].id;
  });

  it("não usa mais crédito do que a cliente tem", async () => {
    const c = await abrirComCorte(cliente);
    expect((await deveFalhar("select public.registrar_pagamento($1, 'credito_cliente', 100, 1, null)", [c])).message).toBe("A cliente tem só R$ 0,00 de crédito.");
  });

  it("crédito já usado não pode ser removido; removendo o uso, o crédito volta", async () => {
    await como(recepcaoA);
    await db.query("select public.reabrir_comanda($1, 'teste de remoção')", [comanda1]);
    expect((await deveFalhar("select public.remover_pagamento($1, 'teste')", [pagamentoCredito])).message).toMatch(/já foi usado/);
    await db.query("select public.reabrir_comanda($1, 'desfazer uso do crédito')", [comanda2]);
    await db.query("select public.remover_pagamento($1, 'uso por engano')", [pagamentoUso]);
    expect(await saldo()).toBe(3000);
    await como(recepcaoA);
    await db.query("select public.remover_pagamento($1, 'crédito por engano')", [pagamentoCredito]);
    expect(await saldo()).toBe(0);
  });

  it("lançamento automático só sai pela comanda (não pela ficha)", async () => {
    const c = await abrirComCorte(cliente);
    await db.query("select public.receber_deixando_credito($1, 'dinheiro', 10000, 2000, 1, null)", [c]);
    await comoAdmin();
    const lanc = (await db.query("select id from public.clientes_saldo where cliente_id = $1 and removido_em is null and pagamento_id is not null", [cliente])).rows[0].id;
    await como(donoA);
    expect((await deveFalhar("select public.remover_saldo_cliente($1, 'tentando pela ficha')", [lanc])).message).toMatch(/veio de um pagamento/);
  });

  it("isolamento: gestor de outro salão não usa nem vê o crédito", async () => {
    await como(donoB);
    expect(Number((await db.query("select public.credito_cliente_comanda($1) as s", [comanda1])).rows[0].s)).toBe(0);
    await deveFalhar("select public.registrar_pagamento($1, 'credito_cliente', 100, 1, null)", [comanda1]);
    expect((await db.query("select count(*)::int n from public.clientes_saldo where cliente_id = $1", [cliente])).rows[0].n).toBe(0);
    await como(recepcaoA);
    const c = await abrirComCorte(cliente);
    expect(Number((await db.query("select public.credito_cliente_comanda($1) as s", [c])).rows[0].s)).toBe(2000);
  });
});
