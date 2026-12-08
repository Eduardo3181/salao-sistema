/**
 * Ficha da cliente (pedido da dona, 08/12/2026): anotações (só dono e profissionais), crédito/débito
 * (lança dono e recepção; profissionais veem) e histórico de atendimentos. Isolamento entre salões e LGPD.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", biaUser = "", daniUser = "", salaoA = "";
let ana = "", corte = "", cliente = "", notaAna = "", notaDono = "";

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
  await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Bia', 'profissional', $2)", [salaoA, biaUser]);
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Coloração', 90, 20000) returning id", [salaoA, cat])).rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

const notas = async () => (await db.query("select texto from public.clientes_anotacoes order by criado_em, texto")).rows.map((r) => r.texto);

describe("Anotações: só dono e profissionais", () => {
  it("profissional e dono escrevem; o histórico não guarda o texto", async () => {
    await como(anaUser);
    notaAna = (await db.query("select public.anotar_cliente($1, $2) as id", [cliente, "Cor 7.1 + ox 20 vol, 35 min"])).rows[0].id;
    await como(donoA);
    notaDono = (await db.query("select public.anotar_cliente($1, $2) as id", [cliente, "Prefere água morna"])).rows[0].id;
    await comoAdmin();
    const log = (await db.query("select antes, depois from public.audit_log where entidade = 'clientes_anotacoes' and entidade_id = $1", [notaAna])).rows;
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain("7.1");
  });

  it("recepção e assistente não veem nem escrevem", async () => {
    await como(recepcaoA);
    expect(await notas()).toEqual([]);
    await deveFalhar("select public.anotar_cliente($1, 'x')", [cliente]);
    await como(daniUser);
    expect(await notas()).toEqual([]);
    await deveFalhar("select public.anotar_cliente($1, 'x')", [cliente]);
  });

  it("outra profissional vê, mas não mexe na anotação da Ana; a Ana mexe na dela", async () => {
    await como(biaUser);
    expect((await notas()).length).toBe(2);
    await deveFalhar("select public.editar_anotacao_cliente($1, 'mudei')", [notaAna]);
    await deveFalhar("select public.apagar_anotacao_cliente($1)", [notaAna]);
    await como(anaUser);
    await db.query("select public.editar_anotacao_cliente($1, 'Cor 7.1 + ox 30 vol')", [notaAna]);
    await deveFalhar("select public.apagar_anotacao_cliente($1)", [notaDono]);
  });

  it("o dono edita e apaga qualquer uma", async () => {
    await como(donoA);
    await db.query("select public.editar_anotacao_cliente($1, 'Cor 7.1 + ox 30 vol, 40 min')", [notaAna]);
    await db.query("select public.apagar_anotacao_cliente($1)", [notaDono]);
    expect(await notas()).toEqual(["Cor 7.1 + ox 30 vol, 40 min"]);
  });

  it("outro salão não vê nem mexe", async () => {
    await como(donoB);
    expect(await notas()).toEqual([]);
    await deveFalhar("select public.anotar_cliente($1, 'x')", [cliente]);
    await deveFalhar("select public.editar_anotacao_cliente($1, 'x')", [notaAna]);
    await deveFalhar("select public.apagar_anotacao_cliente($1)", [notaAna]);
  });
});

describe("Crédito e débito", () => {
  const lancar = "select public.lancar_saldo_cliente($1, $2, $3, $4, null) as id";
  let lanc = "";
  it("recepção lança com a origem; profissional vê, mas não lança", async () => {
    await como(recepcaoA);
    lanc = (await db.query(lancar, [cliente, "credito", 5000, "Pagou adiantado a escova"])).rows[0].id;
    await db.query(lancar, [cliente, "debito", 3000, "Ficou devendo a hidratação"]);
    await deveFalhar(lancar, [cliente, "credito", 0, "Valor zero"]);
    await deveFalhar(lancar, [cliente, "credito", 100, ""]);
    await como(anaUser);
    expect((await db.query("select tipo, valor_centavos::int as v from public.clientes_saldo order by v")).rows).toEqual([
      { tipo: "debito", v: 3000 },
      { tipo: "credito", v: 5000 },
    ]);
    await deveFalhar(lancar, [cliente, "credito", 1000, "Tentativa"]);
  });

  it("assistente e outro salão não veem nem lançam", async () => {
    await como(daniUser);
    expect((await db.query("select id from public.clientes_saldo")).rows).toEqual([]);
    await como(donoB);
    expect((await db.query("select id from public.clientes_saldo")).rows).toEqual([]);
    await deveFalhar(lancar, [cliente, "credito", 1000, "Tentativa"]);
    await deveFalhar("select public.remover_saldo_cliente($1, 'tentativa')", [lanc]);
  });

  it("remover com motivo (fica marcado); o histórico não guarda a origem", async () => {
    await como(recepcaoA);
    await deveFalhar("select public.remover_saldo_cliente($1, '')", [lanc]);
    await db.query("select public.remover_saldo_cliente($1, 'Lançado em dobro')", [lanc]);
    await comoAdmin();
    const log = (await db.query("select depois from public.audit_log where entidade = 'clientes_saldo' and entidade_id = $1", [lanc])).rows;
    expect(log.length).toBe(2);
    expect(JSON.stringify(log)).not.toContain("adiantado");
  });

  it("comanda de dia anterior ainda aberta aparece com o que falta", async () => {
    await como(recepcaoA);
    const c = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cliente])).rows[0].id;
    await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [c, corte, ana]);
    await db.query("select public.registrar_pagamento($1, 'pix', 5000, 1, null)", [c]);
    // hoje ainda não conta como débito
    expect((await db.query("select * from public.comandas_em_aberto_cliente($1)", [cliente])).rows).toEqual([]);
    await comoAdmin();
    await db.query("update public.comandas set aberta_em = now() - interval '2 days' where id = $1", [c]);
    await como(anaUser);
    const r = (await db.query("select comanda_id, falta_centavos::int as falta from public.comandas_em_aberto_cliente($1)", [cliente])).rows;
    expect(r).toEqual([{ comanda_id: c, falta: 15000 }]);
    await como(donoB);
    await deveFalhar("select * from public.comandas_em_aberto_cliente($1)", [cliente]);
  });
});

describe("Histórico de atendimentos", () => {
  it("dono, recepção e profissional veem os serviços com valor; assistente e outro salão não", async () => {
    for (const u of [donoA, recepcaoA, biaUser]) {
      await como(u);
      const r = (await db.query("select item, profissional, valor_centavos::int as v from public.historico_cliente($1)", [cliente])).rows;
      expect(r).toEqual([{ item: "Coloração", profissional: "Ana", v: 20000 }]);
    }
    await como(daniUser);
    await deveFalhar("select * from public.historico_cliente($1)", [cliente]);
    await como(donoB);
    await deveFalhar("select * from public.historico_cliente($1)", [cliente]);
  });
});

describe("Observações do cadastro viram anotação (pedido da dona, 08/12/2026)", () => {
  it("o que chega em observações vira anotação e sai do cadastro; a recepção não vê", async () => {
    await como(recepcaoA);
    const c2 = (await db.query("insert into public.clientes (salao_id, nome, observacoes) values ($1, 'Outra Fictícia', 'Prefere manhã') returning id", [salaoA])).rows[0].id;
    await db.query("update public.clientes set observacoes = 'Alergia a amônia' where id = $1", [c2]);
    expect((await db.query("select observacoes from public.clientes where id = $1", [c2])).rows[0].observacoes).toBeNull();
    expect((await db.query("select id from public.clientes_anotacoes where cliente_id = $1", [c2])).rows).toEqual([]);
    await como(anaUser);
    const textos = (await db.query("select texto from public.clientes_anotacoes where cliente_id = $1 order by texto", [c2])).rows.map((r) => r.texto);
    expect(textos).toEqual(["Alergia a amônia", "Prefere manhã"]);
    await como(donoB);
    expect((await db.query("select id from public.clientes_anotacoes where cliente_id = $1", [c2])).rows).toEqual([]);
  });
});

describe("LGPD", () => {
  it("os dados entregues à cliente trazem anotações e crédito/débito", async () => {
    await como(donoA);
    const d = (await db.query("select public.exportar_dados_cliente($1, $2) as d", [salaoA, cliente])).rows[0].d;
    expect(d.anotacoes.map((a: { texto: string }) => a.texto)).toEqual(["Cor 7.1 + ox 30 vol, 40 min"]);
    expect(d.credito_debito.map((x: { origem: string }) => x.origem)).toEqual(["Ficou devendo a hidratação"]);
  });

  it("apagar os dados da cliente apaga as anotações e a origem dos lançamentos", async () => {
    await como(donoA);
    await db.query("select public.remover_dados_cliente($1, $2)", [salaoA, cliente]);
    await comoAdmin();
    expect((await db.query("select id from public.clientes_anotacoes where cliente_id = $1", [cliente])).rows).toEqual([]);
    const desc = (await db.query("select distinct descricao from public.clientes_saldo where cliente_id = $1", [cliente])).rows.map((r) => r.descricao);
    expect(desc).toEqual(["Dados apagados a pedido da cliente"]);
    await como(anaUser);
    await deveFalhar("select public.anotar_cliente($1, 'nova')", [cliente]);
  });
});
