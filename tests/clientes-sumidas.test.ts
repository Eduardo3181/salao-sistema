/**
 * Clientes que sumiram (pedido da dona, 08/12/2026): quem não vem há X dias.
 * Dono e recepção veem; profissional só com a chave ligada pelo dono, e só as clientes que atendeu.
 * Gasto médio só para o dono. Quem tem horário marcado no futuro fica de fora. Isolamento entre salões.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", biaUser = "", daniUser = "", salaoA = "";
let ana = "", bia = "", corte = "", sumida = "", recente = "", comHorario = "", nunca = "";

const lista = async (dias: number) =>
  (await db.query("select nome, dias_sem_vir, visitas, gasto_medio::int as gasto, profissionais from public.clientes_sumidas($1, $2)", [salaoA, dias])).rows;

async function visita(cliente: string, prof: string, diasAtras: number) {
  await como(recepcaoA);
  const c = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cliente])).rows[0].id;
  await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [c, corte, prof]);
  await db.query("select public.registrar_pagamento($1, 'pix', 10000, 1, null)", [c]);
  const sit = (await db.query("select situacao from public.comandas where id = $1", [c])).rows[0].situacao;
  if (sit !== "fechada") await db.query("select public.fechar_comanda($1, null)", [c]);
  await comoAdmin();
  await db.query("update public.comandas set aberta_em = now() - make_interval(days => $2) where id = $1", [c, diasAtras]);
}

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  biaUser = await criarUsuario();
  daniUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await colocarNaEquipe(salaoA, biaUser, "profissional");
  await comoAdmin();
  await db.query("insert into public.usuarios_salao (salao_id, user_id, perfil) values ($1, $2, 'assistente')", [salaoA, daniUser]);
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2) returning id", [salaoA, anaUser])).rows[0].id;
  bia = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Bia', 'profissional', $2) returning id", [salaoA, biaUser])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 60, 10000) returning id", [salaoA, cat])).rows[0].id;
  const nova = (nome: string) => db.query("insert into public.clientes (salao_id, nome, telefone) values ($1, $2, '11987654321') returning id", [salaoA, nome]).then((r) => r.rows[0].id);
  sumida = await nova("Sumida Fictícia");
  recente = await nova("Recente Fictícia");
  comHorario = await nova("Marcada Fictícia");
  nunca = await nova("Nunca Veio Fictícia");
  await visita(sumida, ana, 200);
  await visita(sumida, ana, 100);
  await visita(recente, bia, 10);
  await visita(comHorario, ana, 100);
  // horário marcado para daqui a 3 dias
  await comoAdmin();
  const ag = (await db.query("insert into public.agendamentos (salao_id, cliente_id) values ($1, $2) returning id", [salaoA, comHorario])).rows[0].id;
  await db.query(
    `insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
     values ($1, $2, $3, $4, date_trunc('hour', now()) + interval '3 days', date_trunc('hour', now()) + interval '3 days 1 hour', 10000)`,
    [salaoA, ag, corte, ana],
  );
  expect(nunca).toBeTruthy();
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Clientes que sumiram", () => {
  it("o dono vê quem não vem há X dias, com visitas e gasto médio; fica de fora quem tem horário marcado e quem nunca veio", async () => {
    await como(donoA);
    expect(await lista(60)).toEqual([{ nome: "Sumida Fictícia", dias_sem_vir: 100, visitas: 2, gasto: 10000, profissionais: "Ana" }]);
    expect(await lista(120)).toEqual([]);
    expect((await lista(5)).map((x) => x.nome)).toEqual(["Recente Fictícia", "Sumida Fictícia"]);
  });

  it("a recepção vê a lista, mas sem o gasto médio", async () => {
    await como(recepcaoA);
    expect(await lista(60)).toEqual([{ nome: "Sumida Fictícia", dias_sem_vir: 100, visitas: 2, gasto: null, profissionais: "Ana" }]);
  });

  it("profissional só vê com a chave ligada, e só as clientes que atendeu", async () => {
    await como(anaUser);
    await deveFalhar("select * from public.clientes_sumidas($1, 60)", [salaoA]);
    await como(donoA);
    await db.query(
      "insert into public.configuracao_salao (salao_id, profissionais_veem_clientes_sumidas) values ($1, true) on conflict (salao_id) do update set profissionais_veem_clientes_sumidas = true",
      [salaoA],
    );
    await como(anaUser);
    expect((await lista(5)).map((x) => [x.nome, x.gasto])).toEqual([["Sumida Fictícia", null]]);
    await como(biaUser);
    expect((await lista(5)).map((x) => x.nome)).toEqual(["Recente Fictícia"]);
  });

  it("recepção e profissional não ligam a chave; a mudança fica no histórico", async () => {
    for (const quem of [recepcaoA, anaUser]) {
      await como(quem);
      const r = await db.query("update public.configuracao_salao set profissionais_veem_clientes_sumidas = false where salao_id = $1", [salaoA]);
      expect(r.rowCount).toBe(0);
    }
    await comoAdmin();
    const log = (await db.query("select depois from public.audit_log where entidade = 'configuracao_salao' and salao_id = $1 order by em desc limit 1", [salaoA])).rows[0];
    expect(log.depois.profissionais_veem_clientes_sumidas).toBe(true);
  });

  it("assistente e outro salão não veem", async () => {
    await como(daniUser);
    await deveFalhar("select * from public.clientes_sumidas($1, 60)", [salaoA]);
    await como(donoB);
    await deveFalhar("select * from public.clientes_sumidas($1, 60)", [salaoA]);
  });

  it("número de dias inválido é recusado", async () => {
    await como(donoA);
    await deveFalhar("select * from public.clientes_sumidas($1, 0)", [salaoA]);
  });
});
