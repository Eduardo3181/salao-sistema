/**
 * Permuta e dívida no pagamento da comanda (decisões da dona, 08/12/2026).
 * - Permuta e dívida fecham a comanda, mas ficam fora do caixa e do "Entrou" dos relatórios.
 * - Dívida só com cliente; aparece na ficha; a cliente paga depois pela ficha (entra no caixa do dia).
 * - Recebimento de dívida: só dono e recepção; nunca passa do que ela deve; abate a mais antiga primeiro.
 * - Comissão liberada pelo recebimento: só o servidor grava; desfazer o recebimento estorna.
 * - Isolamento: outro salão não vê nem mexe.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, comoServidor, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "";
let salaoA = "", salaoB = "";
let ana = "", corte = "", cliente = "", clienteB = "";
let comandaPermuta = "", comandaDivida1 = "", comandaDivida2 = "", itemDivida1 = "";
let hoje = "";

const abrirComCorte = async (cli: string) => {
  await como(recepcaoA);
  const id = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cli])).rows[0].id;
  await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [id, corte, ana]);
  return id as string;
};
const pagar = (comanda: string, forma: string, valor: number) =>
  db.query("select public.registrar_pagamento($1, $2::public.forma_pagamento, $3, 1, null) as r", [comanda, forma, valor]);
const caixa = async () => (await db.query("select public.resumo_caixa($1, $2::date) as r", [salaoA, hoje])).rows[0].r;
const dividas = async () =>
  (await db.query("select comanda_id, valor_centavos::int as valor, pago_centavos::int as pago, falta_centavos::int as falta from public.dividas_cliente($1)", [cliente]))
    .rows;
const receber = "select public.receber_divida_cliente($1, $2::public.forma_pagamento, $3, $4, $5) as r";

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await comoAdmin();
  hoje = (await db.query("select privado.hoje_brasilia()::text as d")).rows[0].d;
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2) returning id", [salaoA, anaUser]))
    .rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 45, 10000) returning id", [salaoA, cat]))
    .rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Teste') returning id", [salaoA])).rows[0].id;
  clienteB = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente B') returning id", [salaoB])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Permuta e dívida no pagamento", () => {
  it("dívida não pode ficar com cliente cujos dados foram apagados (LGPD)", async () => {
    await comoAdmin();
    const outra = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Outra Cliente') returning id", [salaoA])).rows[0].id;
    const c = await abrirComCorte(outra);
    await comoAdmin();
    await db.query("update public.clientes set removido_em = now() where id = $1", [outra]);
    await como(recepcaoA);
    await deveFalhar("select public.registrar_pagamento($1, 'divida', 10000, 1, null)", [c]);
  });

  it("permuta e dívida não aceitam troco nem parcelas", async () => {
    const c = await abrirComCorte(cliente);
    await deveFalhar("select public.registrar_pagamento($1, 'permuta', 5000, 1, 6000)", [c]);
    await deveFalhar("select public.registrar_pagamento($1, 'divida', 5000, 3, null)", [c]);
  });

  it("permuta fecha a comanda e fica fora do caixa", async () => {
    comandaPermuta = await abrirComCorte(cliente);
    const r = (await pagar(comandaPermuta, "permuta", 10000)).rows[0].r;
    expect(r.fechou).toBe(true);
  });

  it("dívida (parte) + pix fecha a comanda", async () => {
    comandaDivida1 = await abrirComCorte(cliente);
    await pagar(comandaDivida1, "pix", 4000);
    const r = (await pagar(comandaDivida1, "divida", 6000)).rows[0].r;
    expect(r.fechou).toBe(true);
    comandaDivida2 = await abrirComCorte(cliente);
    await pagar(comandaDivida2, "divida", 10000);
    await comoAdmin();
    // No teste tudo acontece no mesmo instante; a segunda dívida passa a ser 1 minuto mais nova (a ordem importa).
    await db.query("update public.pagamentos set criado_em = criado_em + interval '1 minute' where comanda_id = $1", [comandaDivida2]);
    itemDivida1 = (await db.query("select id from public.comanda_itens where comanda_id = $1", [comandaDivida1])).rows[0].id;
  });

  it("caixa do dia: só o pix entra; permuta e dívida aparecem à parte", async () => {
    await como(recepcaoA);
    const c = await caixa();
    expect(c.entradas_por_forma).toEqual({ pix: 4000 });
    expect(Number(c.permutas)).toBe(10000);
    expect(Number(c.dividas)).toBe(16000);
    expect(Number(c.esperado_dinheiro)).toBe(0);
  });

  it("relatório: Entrou sem permuta e dívida; linha à parte com o total devido", async () => {
    await como(donoA);
    const r = (await db.query("select public.relatorio_periodo($1, $2::date, $2::date) as r", [salaoA, hoje])).rows[0].r;
    expect(Number(r.resultado.entradas)).toBe(4000);
    expect(r.por_forma.map((f: { forma: string }) => f.forma)).toEqual(["pix"]);
    expect(r.sem_dinheiro).toMatchObject({ permuta: 10000, permuta_quantidade: 1, divida: 16000, divida_quantidade: 2, dividas_em_aberto: 16000 });
  });

  it("a ficha mostra as dívidas (dono, recepção e profissional); outro salão não", async () => {
    for (const quem of [donoA, recepcaoA, anaUser]) {
      await como(quem);
      expect(await dividas()).toEqual([
        { comanda_id: comandaDivida1, valor: 6000, pago: 0, falta: 6000 },
        { comanda_id: comandaDivida2, valor: 10000, pago: 0, falta: 10000 },
      ]);
    }
    await como(donoB);
    await deveFalhar("select * from public.dividas_cliente($1)", [cliente]);
  });
});

describe("A cliente paga a dívida", () => {
  it("profissional e outro salão não recebem; forma e valor inválidos são recusados", async () => {
    await como(anaUser);
    await deveFalhar(receber, [cliente, "pix", 1000, 1, null]);
    await como(donoB);
    await deveFalhar(receber, [cliente, "pix", 1000, 1, null]);
    await como(recepcaoA);
    await deveFalhar(receber, [cliente, "permuta", 1000, 1, null]);
    await deveFalhar(receber, [cliente, "divida", 1000, 1, null]);
    await deveFalhar(receber, [cliente, "pix", 16001, 1, null]); // mais do que deve
    await deveFalhar(receber, [cliente, "pix", 0, 1, null]);
    await deveFalhar(receber, [cliente, "pix", 1000, 1, 2000]); // troco só no dinheiro
    await como(donoB);
    await deveFalhar(receber, [clienteB, "pix", 1000, 1, null]); // não deve nada
  });

  it("abate a mais antiga primeiro, entra no caixa de hoje e calcula o troco", async () => {
    await como(recepcaoA);
    const r = (await db.query(receber, [cliente, "dinheiro", 8000, 1, 10000])).rows[0].r;
    expect(r.recebimentos).toHaveLength(2);
    expect(Number(r.troco_centavos)).toBe(2000);
    expect(Number(r.falta_centavos)).toBe(8000);
    expect(await dividas()).toEqual([
      { comanda_id: comandaDivida1, valor: 6000, pago: 6000, falta: 0 },
      { comanda_id: comandaDivida2, valor: 10000, pago: 2000, falta: 8000 },
    ]);
    const c = await caixa();
    expect(c.entradas_por_forma).toEqual({ pix: 4000, dinheiro: 8000 });
    expect(Number(c.dividas_recebidas)).toBe(8000);
    expect(Number(c.esperado_dinheiro)).toBe(8000); // o troco não fica na gaveta
  });

  it("o recebimento não muda o que foi pago na comanda (ela continua fechada e quitada)", async () => {
    await como(recepcaoA);
    const r = (await db.query("select public.resumo_comanda($1) as r", [comandaDivida1])).rows[0].r;
    expect(Number(r.pago_centavos)).toBe(10000);
    expect(Number(r.falta_centavos)).toBe(0);
  });

  it("não dá para reabrir a comanda com dívida já paga em parte", async () => {
    await como(donoA);
    await deveFalhar("select public.reabrir_comanda($1, 'teste de reabertura')", [comandaDivida1]);
  });
});

describe("Comissão liberada pela dívida paga", () => {
  let recebimento = "";
  const gravarQuitacao = "select public.gravar_comissoes_quitacao($1, $2) as ok";
  const lanc = () => JSON.stringify([{ item_id: itemDivida1, profissional_id: ana, papel: "profissional", valor_centavos: 3000, snapshot: { tipo: "divida_paga" } }]);

  beforeAll(async () => {
    await comoAdmin();
    recebimento = (await db.query("select id from public.pagamentos where comanda_id = $1 and quita_divida_de is not null", [comandaDivida1])).rows[0].id;
  });

  it("ninguém da equipe grava; o servidor espera a comissão da comanda estar calculada", async () => {
    for (const quem of [donoA, recepcaoA, anaUser, donoB]) {
      await como(quem);
      await deveFalhar(gravarQuitacao, [recebimento, lanc()]);
    }
    await comoServidor();
    expect((await db.query(gravarQuitacao, [recebimento, lanc()])).rows[0].ok).toBe(false);
  });

  it("o servidor recusa comissão para quem não fez o item", async () => {
    await comoServidor();
    await db.query("select public.gravar_comissoes($1, (select fechada_em from public.comandas where id = $1), $2, '[]', '[]')", [
      comandaDivida1,
      JSON.stringify([{ item_id: itemDivida1, snapshot: { v: 1 } }]),
    ]);
    await comoAdmin();
    const outro = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Outra', 'profissional') returning id", [salaoA])).rows[0].id;
    await comoServidor();
    const errado = JSON.stringify([{ item_id: itemDivida1, profissional_id: outro, papel: "profissional", valor_centavos: 3000 }]);
    await deveFalhar(gravarQuitacao, [recebimento, errado]);
  });

  it("grava uma vez; chamar de novo não duplica", async () => {
    await comoServidor();
    expect((await db.query(gravarQuitacao, [recebimento, lanc()])).rows[0].ok).toBe(true);
    expect((await db.query(gravarQuitacao, [recebimento, lanc()])).rows[0].ok).toBe(true);
    await como(anaUser);
    const c = (await db.query("select valor_centavos::int as v from public.comissoes where quitacao_id = $1", [recebimento])).rows;
    expect(c).toEqual([{ v: 3000 }]);
  });

  it("desfazer o recebimento: só dono/recepção, com motivo; estorna a comissão e a dívida volta", async () => {
    await como(anaUser);
    await deveFalhar("select public.remover_recebimento_divida($1, 'lançado errado')", [recebimento]);
    await como(donoB);
    await deveFalhar("select public.remover_recebimento_divida($1, 'lançado errado')", [recebimento]);
    await como(recepcaoA);
    await deveFalhar("select public.remover_recebimento_divida($1, 'x')", [recebimento]);
    await db.query("select public.remover_recebimento_divida($1, 'lançado errado')", [recebimento]);
    expect((await dividas())[0]).toEqual({ comanda_id: comandaDivida1, valor: 6000, pago: 0, falta: 6000 });
    await como(donoA);
    const soma = (await db.query("select coalesce(sum(valor_centavos), 0)::int as s from public.comissoes where quitacao_id = $1", [recebimento])).rows[0].s;
    expect(soma).toBe(0);
    await deveFalhar("select public.remover_recebimento_divida($1, 'de novo')", [recebimento]); // já desfeito
  });
});

describe("Isolamento", () => {
  it("outro salão não vê os pagamentos de dívida nem as comissões liberadas", async () => {
    await como(donoB);
    expect((await db.query("select count(*)::int as n from public.pagamentos where salao_id = $1", [salaoA])).rows[0].n).toBe(0);
    expect((await db.query("select count(*)::int as n from public.comissoes where salao_id = $1", [salaoA])).rows[0].n).toBe(0);
  });

  it("funções do servidor não ficam abertas para a equipe", async () => {
    await como(donoA);
    await deveFalhar("select public.total_comanda_servidor($1)", [comandaDivida1]);
  });
});
