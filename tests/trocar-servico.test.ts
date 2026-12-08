/**
 * Trocar o serviço de um item da comanda (pedido da dona, 07/12/2026): ex.: marcou Secagem e fez Escova.
 * O item passa para o serviço novo (preço do cadastro) e o horário na agenda muda junto.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", biaUser = "", salaoA = "", salaoB = "";
let ana = "", secagem = "", escova = "", escovaB = "", cessi = "", produto = "";
let comanda = "", item = "", agItem = "";

const emDias = (dias: number, hora: string) => {
  const d = new Date(Date.now() + dias * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return `${d}T${hora}:00-03:00`;
};
const trocar = "select public.trocar_servico_item($1, $2)";
const doItem = async () => {
  await comoAdmin();
  return (await db.query("select servico_id, preco_unitario_centavos::int as preco, desconto_centavos::int as desconto from public.comanda_itens where id = $1", [item])).rows[0];
};
const daAgenda = async () => {
  await comoAdmin();
  return (await db.query("select servico_id, preco_centavos::int as preco from public.agendamento_itens where id = $1", [agItem])).rows[0];
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  biaUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await colocarNaEquipe(salaoA, biaUser, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2) returning id", [salaoA, anaUser])).rows[0].id;
  await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Bia', 'profissional', $2)", [salaoA, biaUser]);
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  const serv = async (salao: string, categoria: string, nome: string, preco: number) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, 40, $4) returning id", [salao, categoria, nome, preco])).rows[0].id;
  secagem = await serv(salaoA, cat, "Secagem", 4000);
  escova = await serv(salaoA, cat, "Escova", 6000);
  const catB = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoB])).rows[0].id;
  escovaB = await serv(salaoB, catB, "Escova", 5000);
  produto = (await db.query("insert into public.produtos (salao_id, nome, preco_centavos) values ($1, 'Shampoo', 3000) returning id", [salaoA])).rows[0].id;
  cessi = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salaoA])).rows[0].id;

  await como(recepcaoA);
  const ag = (await db.query("select public.criar_agendamento($1, $2, $3::jsonb) as id", [
    salaoA, cessi, JSON.stringify([{ servico_id: secagem, profissional_id: ana, inicio: emDias(1, "10:00") }]),
  ])).rows[0].id;
  comanda = (await db.query("select public.abrir_comanda($1, $2, $3) as id", [salaoA, cessi, ag])).rows[0].id;
  await comoAdmin();
  ({ id: item, agendamento_item_id: agItem } = (await db.query("select id, agendamento_item_id from public.comanda_itens where comanda_id = $1", [comanda])).rows[0]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Trocar Secagem por Escova", () => {
  it("o item vira Escova com o preço do cadastro, e a agenda muda junto", async () => {
    await como(recepcaoA);
    await db.query("select public.alterar_item_comanda($1, 1, 4000, 500)", [item]); // tinha desconto
    await db.query(trocar, [item, escova]);
    expect(await doItem()).toEqual({ servico_id: escova, preco: 6000, desconto: 0 });
    expect(await daAgenda()).toEqual({ servico_id: escova, preco: 6000 });
    await como(recepcaoA);
    expect((await db.query("select public.resumo_comanda($1) as r", [comanda])).rows[0].r.total_centavos).toBe(6000);
  });

  it("a profissional do item pode trocar; outra profissional não", async () => {
    await como(anaUser);
    await db.query(trocar, [item, secagem]);
    expect((await doItem()).servico_id).toBe(secagem);
    await como(biaUser);
    await deveFalhar(trocar, [item, escova]);
  });

  it("recusa: mesmo serviço, serviço de outro salão, produto e outro salão mexendo", async () => {
    await como(recepcaoA);
    await deveFalhar(trocar, [item, secagem]);
    await deveFalhar(trocar, [item, escovaB]);
    const p = (await db.query("select public.lancar_item_comanda($1, 'produto', $2, null, 1, null, 0) as id", [comanda, produto])).rows[0].id;
    await deveFalhar(trocar, [p, escova]);
    await como(donoB);
    await deveFalhar(trocar, [item, escova]);
    expect((await doItem()).servico_id).toBe(secagem);
  });

  it("com a comanda fechada não troca", async () => {
    await como(recepcaoA);
    await db.query(trocar, [item, escova]);
    await db.query("select public.registrar_pagamento($1, 'pix', 9000, 1, null)", [comanda]);
    await deveFalhar(trocar, [item, secagem]);
    expect((await doItem()).servico_id).toBe(escova);
  });
});
