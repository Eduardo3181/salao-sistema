/**
 * Histórico do sistema anterior (pedido e decisões da dona, 11/12/2026): só consulta.
 * Quem importa, como a cliente é achada, não duplicar, desfazer, LGPD, "Clientes que sumiram" e isolamento.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", profUser = "", salaoA = "", salaoB = "";
let maria = "", joana = "";
const lote1 = "11111111-1111-4111-8111-111111111111";
const lote2 = "22222222-2222-4222-8222-222222222222";
const importar = "select public.importar_historico($1, $2::jsonb, $3) as r";
const linha = (o: Record<string, unknown>) => ({ data: "2024-05-10", cliente: "Maria Fictícia", telefone: null, servico: "Corte", profissional: "Ana", valor_centavos: 8000, ...o });
const doCliente = async (cliente: string) =>
  (await db.query("select data::text, servico, profissional, valor_centavos::int as valor from public.historico_antigo where cliente_id = $1 order by data, servico", [cliente])).rows;

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  profUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, profUser, "profissional");
  await comoAdmin();
  await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2)", [salaoA, profUser]);
  maria = (await db.query("insert into public.clientes (salao_id, nome, telefone) values ($1, 'Maria Fictícia', '11987654321') returning id", [salaoA])).rows[0].id;
  joana = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Joana Exemplo') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Importar o histórico antigo", () => {
  it("só o dono do salão importa", async () => {
    for (const quem of [recepcaoA, profUser, donoB]) {
      await como(quem);
      await deveFalhar(importar, [salaoA, JSON.stringify([linha({})]), lote1]);
    }
  });

  it("acha pelo telefone, pelo nome sem acento/maiúscula, e cadastra quem não existe", async () => {
    await como(donoA);
    const r = (
      await db.query(importar, [
        salaoA,
        JSON.stringify([
          linha({ cliente: "Maria F.", telefone: "11987654321" }), // nome diferente, mesmo telefone
          linha({ cliente: "  JOANA   exemplo ", servico: "Mão", valor_centavos: null, profissional: null }),
          linha({ cliente: "Joana Exemplo", telefone: "11911112222", data: "2024-06-01", servico: "Pé", profissional: "Bia" }), // telefone novo: acha pelo nome
          linha({ cliente: "Paula Nova Fictícia", telefone: "11933334444", data: "2023-01-15" }),
        ]),
        lote1,
      ])
    ).rows[0].r;
    expect(r).toEqual({ inseridas: 4, repetidas: 0, clientes_novas: 1 });
    await comoAdmin();
    expect(await doCliente(maria)).toEqual([{ data: "2024-05-10", servico: "Corte", profissional: "Ana", valor: 8000 }]);
    expect((await doCliente(joana)).map((x) => x.servico)).toEqual(["Mão", "Pé"]);
    const nova = (await db.query("select id, telefone from public.clientes where salao_id = $1 and nome = 'Paula Nova Fictícia'", [salaoA])).rows;
    expect(nova).toHaveLength(1);
    expect(nova[0].telefone).toBe("11933334444");
  });

  it("importar a mesma planilha de novo não duplica", async () => {
    await como(donoA);
    const r = (await db.query(importar, [salaoA, JSON.stringify([linha({ telefone: "11987654321" }), linha({ data: "2024-07-01" })]), lote2])).rows[0].r;
    expect(r).toEqual({ inseridas: 1, repetidas: 1, clientes_novas: 0 });
  });

  it("recusa data no futuro e lote de outro salão", async () => {
    await como(donoA);
    await deveFalhar(importar, [salaoA, JSON.stringify([linha({ data: "2099-01-01" })]), "33333333-3333-4333-8333-333333333333"]);
    await como(donoB);
    await deveFalhar(importar, [salaoB, JSON.stringify([linha({})]), lote1]);
  });

  it("dono, recepção e profissional veem; outro salão não", async () => {
    for (const quem of [donoA, recepcaoA, profUser]) {
      await como(quem);
      expect((await db.query("select count(*)::int as n from public.historico_antigo where cliente_id = $1", [maria])).rows[0].n).toBe(2);
    }
    await como(donoB);
    expect((await db.query("select count(*)::int as n from public.historico_antigo")).rows[0].n).toBe(0);
    await deveFalhar("insert into public.historico_antigo (salao_id, cliente_id, data, servico, lote) values ($1, $2, '2024-01-01', 'x', $3)", [salaoA, maria, lote1]);
  });

  it("conta em Clientes que sumiram (com a última visita e a profissional)", async () => {
    await como(donoA);
    const s = (await db.query("select nome, ultima_visita::text as u, visitas, profissionais from public.clientes_sumidas($1, 60)", [salaoA])).rows;
    const m = s.find((x) => x.nome === "Maria Fictícia");
    expect(m).toMatchObject({ u: "2024-07-01", visitas: 2, profissionais: "Ana" });
    // profissional vê as clientes que atendeu (pelo nome no histórico), se o dono permitir
    await comoAdmin();
    await db.query(
      "insert into public.configuracao_salao (salao_id, profissionais_veem_clientes_sumidas) values ($1, true) on conflict (salao_id) do update set profissionais_veem_clientes_sumidas = true",
      [salaoA],
    );
    await como(profUser);
    const p = (await db.query("select nome from public.clientes_sumidas($1, 60)", [salaoA])).rows.map((x) => x.nome);
    expect(p).toContain("Maria Fictícia");
    expect(p).not.toContain("Joana Exemplo"); // atendida pela Bia e sem profissional
  });

  it("desfazer apaga só o lote escolhido", async () => {
    await como(recepcaoA);
    await deveFalhar("select public.desfazer_importacao_historico($1, $2)", [salaoA, lote2]);
    await como(donoA);
    expect((await db.query("select public.desfazer_importacao_historico($1, $2) as n", [salaoA, lote2])).rows[0].n).toBe(1);
    await comoAdmin();
    expect(await doCliente(maria)).toHaveLength(1);
  });

  it("LGPD: baixar dados inclui o histórico; apagar dados apaga o histórico", async () => {
    await como(donoA);
    const dados = (await db.query("select public.exportar_dados_cliente($1, $2) as d", [salaoA, maria])).rows[0].d;
    expect(dados.historico_sistema_anterior).toHaveLength(1);
    await db.query("select public.remover_dados_cliente($1, $2)", [salaoA, maria]);
    await comoAdmin();
    expect(await doCliente(maria)).toHaveLength(0);
  });
});
