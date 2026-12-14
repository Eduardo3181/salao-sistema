/**
 * Pedido da dona (13/12/2026): excluir categoria de serviços. Só o dono e só categoria vazia.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let dono = "", recep = "", donoB = "", salao = "", vazia = "", cheia = "";
const existe = async (id: string) => {
  await comoAdmin();
  return (await db.query("select count(*)::int n from public.categorias_servico where id = $1", [id])).rows[0].n === 1;
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  dono = await criarUsuario();
  recep = await criarUsuario();
  donoB = await criarUsuario();
  salao = await criarSalao(dono, "Salão Categorias");
  await criarSalao(donoB, "Outro Salão");
  await colocarNaEquipe(salao, recep, "recepcao");
  await comoAdmin();
  vazia = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'depilação') returning id", [salao])).rows[0].id;
  cheia = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Unha') returning id", [salao])).rows[0].id;
  await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos, ativo) values ($1, $2, 'Mão', 40, 3500, false)", [salao, cheia]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Excluir categoria", () => {
  it("recepção, dono de outro salão e visitante não excluem", async () => {
    for (const quem of [recep, donoB, null]) {
      await como(quem);
      await deveFalhar("select public.excluir_categoria($1)", [vazia]);
    }
    expect(await existe(vazia)).toBe(true);
  });

  it("categoria com serviço (mesmo desativado) não é excluída, com mensagem clara", async () => {
    await como(dono);
    const e = await deveFalhar("select public.excluir_categoria($1)", [cheia]);
    expect(e.message).toBe('A categoria "Unha" ainda tem 1 serviço. Mude esses serviços de categoria antes de excluir.');
    expect(await existe(cheia)).toBe(true);
  });

  it("o dono exclui a categoria vazia e fica no registro de atividades", async () => {
    await como(dono);
    await db.query("select public.excluir_categoria($1)", [vazia]);
    expect(await existe(vazia)).toBe(false);
    const log = (await db.query("select acao, user_id, antes->>'nome' as nome from public.audit_log where entidade = 'categorias_servico' and entidade_id = $1 and acao = 'delete'", [vazia])).rows;
    expect(log).toEqual([{ acao: "delete", user_id: dono, nome: "depilação" }]);
  });

  it("ninguém apaga categoria direto na tabela (só pela porta)", async () => {
    await como(dono);
    const r = await db.query("savepoint s").then(() => db.query("delete from public.categorias_servico where id = $1", [cheia]).catch((e: Error) => e));
    await db.query("rollback to savepoint s");
    expect(r instanceof Error || (r as { rowCount: number }).rowCount === 0).toBe(true);
    expect(await existe(cheia)).toBe(true);
  });
});
