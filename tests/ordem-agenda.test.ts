/**
 * Ordem dos profissionais na agenda: o dono sobe e desce com setas; quem é cadastrado depois entra no fim.
 * Só o dono muda; isolamento entre salões.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", salaoA = "", salaoB = "";
const ids: Record<string, string> = {};
const mover = "select public.mover_profissional($1, $2)";
const agenda = async () => (await db.query("select nome from public.minhas_agendas($1)", [salaoA])).rows.map((r) => r.nome);

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await como(donoA);
  for (const nome of ["Carla", "Ana", "Bia"]) {
    ids[nome] = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, $2, 'profissional') returning id", [salaoA, nome])).rows[0].id;
  }
  ids.Duda = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Duda', 'assistente') returning id", [salaoA])).rows[0].id;
  await como(donoB);
  ids.DoB = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Do B', 'profissional') returning id", [salaoB])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Ordem dos profissionais na agenda", () => {
  it("quem é cadastrado depois entra no fim (não em ordem alfabética)", async () => {
    await como(donoA);
    expect(await agenda()).toEqual(["Carla", "Ana", "Bia"]);
  });

  it("o dono sobe e desce; no começo ou no fim não acontece nada", async () => {
    await como(donoA);
    await db.query(mover, [ids.Bia, true]);
    expect(await agenda()).toEqual(["Carla", "Bia", "Ana"]);
    await db.query(mover, [ids.Carla, false]);
    expect(await agenda()).toEqual(["Bia", "Carla", "Ana"]);
    await db.query(mover, [ids.Bia, true]); // já é a primeira
    await db.query(mover, [ids.Ana, false]); // já é a última
    expect(await agenda()).toEqual(["Bia", "Carla", "Ana"]);
  });

  it("pula quem está desativado e não mistura com assistentes", async () => {
    await como(donoA);
    await db.query("update public.profissionais set ativo = false where id = $1", [ids.Carla]);
    await db.query(mover, [ids.Ana, true]); // passa por cima da Carla (desativada) e troca com a Bia
    await db.query("update public.profissionais set ativo = true where id = $1", [ids.Carla]);
    expect(await agenda()).toEqual(["Ana", "Carla", "Bia"]);
    await db.query(mover, [ids.Duda, true]); // assistente sozinha no grupo: nada muda
    expect(await agenda()).toEqual(["Ana", "Carla", "Bia"]);
  });

  it("recepção, dono de outro salão e quem não está logado não mudam a ordem", async () => {
    for (const quem of [recepcaoA, donoB, null]) {
      await como(quem);
      await deveFalhar(mover, [ids.Bia, true]);
    }
    await como(donoA);
    expect(await agenda()).toEqual(["Ana", "Carla", "Bia"]);
    // e ninguém muda a posição direto na tabela
    await deveFalhar("update public.profissionais set ordem = 0 where id = $1", [ids.Bia]);
  });

  it("a ordem de um salão não mexe na do outro", async () => {
    await comoAdmin();
    const b = (await db.query("select ordem from public.profissionais where id = $1", [ids.DoB])).rows[0].ordem;
    expect(b).toBe(1);
  });

  it("a mudança fica no histórico", async () => {
    await comoAdmin();
    const n = (
      await db.query(
        "select count(*)::int as n from public.audit_log where salao_id = $1 and entidade = 'profissionais' and acao = 'update' and antes->>'ordem' is distinct from depois->>'ordem'",
        [salaoA],
      )
    ).rows[0].n;
    expect(n).toBeGreaterThan(0);
  });
});
