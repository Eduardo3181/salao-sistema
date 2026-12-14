/**
 * Pedido da dona (13/12/2026): foto de cada profissional, mostrada na agenda.
 * A foto fica num local privado: só a equipe do próprio salão vê; só o gestor envia, troca e grava.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", recepA = "", profUserA = "", donoB = "", salaoA = "", salaoB = "", ana = "";
const arquivo = (salao: string, nome = "ana-1.jpg") => `${salao}/${nome}`;
const enviar = "insert into storage.objects (bucket_id, name, owner_id) values ('fotos-profissionais', $1, $2)";
const ver = async (nome: string) => (await db.query("select count(*)::int n from storage.objects where bucket_id = 'fotos-profissionais' and name = $1", [nome])).rows[0].n;

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  recepA = await criarUsuario();
  profUserA = await criarUsuario();
  donoB = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão Fotos");
  salaoB = await criarSalao(donoB, "Outro Salão Fotos");
  await colocarNaEquipe(salaoA, recepA, "recepcao");
  await colocarNaEquipe(salaoA, profUserA, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Ana Teste') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Foto do profissional", () => {
  it("o local das fotos é privado (sem endereço público)", async () => {
    await comoAdmin();
    expect((await db.query("select public from storage.buckets where id = 'fotos-profissionais'")).rows[0].public).toBe(false);
  });

  it("o gestor envia na pasta do próprio salão e grava no cadastro", async () => {
    await como(donoA);
    await db.query(enviar, [arquivo(salaoA), donoA]);
    await db.query("update public.profissionais set foto_path = $2 where id = $1", [ana, arquivo(salaoA)]);
    await comoAdmin();
    expect((await db.query("select foto_path from public.profissionais where id = $1", [ana])).rows[0].foto_path).toBe(arquivo(salaoA));
  });

  it("recepção, profissional e gestor de outro salão não enviam; ninguém envia fora de uma pasta de salão", async () => {
    await como(recepA);
    await deveFalhar(enviar, [arquivo(salaoA, "recepcao.jpg"), recepA]);
    await como(profUserA);
    await deveFalhar(enviar, [arquivo(salaoA, "prof.jpg"), profUserA]);
    await como(donoB);
    await deveFalhar(enviar, [arquivo(salaoA, "invasao.jpg"), donoB]);
    await como(donoA);
    await deveFalhar(enviar, ["nao-e-salao/foto.jpg", donoA]);
  });

  it("a equipe do salão vê a foto; outro salão e visitante não", async () => {
    for (const quem of [donoA, recepA, profUserA]) {
      await como(quem);
      expect(await ver(arquivo(salaoA))).toBe(1);
    }
    await como(donoB);
    expect(await ver(arquivo(salaoA))).toBe(0);
    await como(null);
    expect(await ver(arquivo(salaoA))).toBe(0);
  });

  it("outro salão não troca a foto; o cadastro só aceita arquivo da pasta do próprio salão", async () => {
    await como(donoB);
    const r = await db.query("update storage.objects set name = $2 where bucket_id = 'fotos-profissionais' and name = $1", [arquivo(salaoA), arquivo(salaoB, "roubada.jpg")]);
    expect(r.rowCount).toBe(0);
    await como(donoA);
    await deveFalhar("update public.profissionais set foto_path = $2 where id = $1", [ana, arquivo(salaoB, "de-outro.jpg")]);
    await deveFalhar("update public.profissionais set foto_path = $2 where id = $1", [ana, `${salaoA}/../x.jpg`]);
  });

  it("recepção não grava a foto no cadastro", async () => {
    await como(recepA);
    const r = await db.query("update public.profissionais set foto_path = null where id = $1", [ana]);
    expect(r.rowCount).toBe(0);
  });
});
