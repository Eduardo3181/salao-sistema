/**
 * Importar produtos no banco: só o dono; pula nomes já cadastrados; isolamento entre salões.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();
const importar = "select public.importar_produtos($1, $2::jsonb) as r";
let donoA = "", donoB = "", recepcaoA = "", salaoA = "", salaoB = "";

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await comoAdmin();
  await db.query("insert into public.produtos (salao_id, nome, preco_centavos) values ($1, 'Esmalte', 1200)", [salaoA]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

const linhas = JSON.stringify([
  { nome: "Shampoo 300ml", preco_centavos: 4500, custo_centavos: 2000, categoria: "Cabelo", marca: "Marca X" },
  { nome: "esmalte", preco_centavos: 1500, custo_centavos: null }, // já existe (nome igual, outra caixa)
  { nome: "Máscara", preco_centavos: 6000, custo_centavos: null },
]);

describe("Importar produtos", () => {
  it("recepção, dono de outro salão e quem não está logado não importam", async () => {
    for (const quem of [recepcaoA, donoB, null]) {
      await como(quem);
      await deveFalhar(importar, [salaoA, linhas]);
    }
  });

  it("o dono importa; o que já existe é pulado", async () => {
    await como(donoA);
    const r = (await db.query(importar, [salaoA, linhas])).rows[0].r;
    expect(r).toEqual({ inseridos: 2, ja_existiam: 1 });
    await comoAdmin();
    const p = (
      await db.query("select nome, preco_centavos::int as preco, custo_centavos::int as custo, categoria, marca from public.produtos where salao_id = $1 order by nome", [salaoA])
    ).rows;
    expect(p).toEqual([
      { nome: "Esmalte", preco: 1200, custo: null, categoria: null, marca: null },
      { nome: "Máscara", preco: 6000, custo: null, categoria: null, marca: null },
      { nome: "Shampoo 300ml", preco: 4500, custo: 2000, categoria: "Cabelo", marca: "Marca X" },
    ]);
  });

  it("não aparece no outro salão", async () => {
    await comoAdmin();
    const n = (await db.query("select count(*)::int as n from public.produtos where salao_id = $1", [salaoB])).rows[0].n;
    expect(n).toBe(0);
  });

  it("linha com valor inválido desfaz tudo (nada é gravado)", async () => {
    await como(donoA);
    await deveFalhar(importar, [salaoA, JSON.stringify([{ nome: "Novo", preco_centavos: 100 }, { nome: "Ruim", preco_centavos: -5 }])]);
    await comoAdmin();
    const n = (await db.query("select count(*)::int as n from public.produtos where salao_id = $1 and nome = 'Novo'", [salaoA])).rows[0].n;
    expect(n).toBe(0);
  });
});
