/**
 * Correção pedida pela dona (17/12/2026): ao fechar a comanda, pagamentos e caixinhas vão para o mesmo dia dela;
 * e "Fechar comanda" não fecha se recebeu mais do que o total.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let dono = "", recep = "", salao = "", ana = "", corte = "", escova = "", cliente = "";
let hoje = "", ontem = "";

const abrir = async () => {
  await como(recep);
  const id = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salao, cliente])).rows[0].id as string;
  await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [id, corte, ana]);
  return id;
};
const dias = async (comanda: string) => {
  await comoAdmin();
  const c = (await db.query("select data_lancamento::text d from public.comandas where id = $1", [comanda])).rows[0].d;
  const p = (await db.query("select data_lancamento::text d from public.pagamentos where comanda_id = $1 and removido_em is null order by criado_em", [comanda])).rows.map((x) => x.d);
  return { comanda: c, pagamentos: p };
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  dono = await criarUsuario();
  recep = await criarUsuario();
  salao = await criarSalao(dono, "Salão Datas");
  await colocarNaEquipe(salao, recep, "recepcao");
  await comoAdmin();
  hoje = (await db.query("select privado.hoje_brasilia()::text as d")).rows[0].d;
  ontem = (await db.query("select (privado.hoje_brasilia() - 1)::text as d")).rows[0].d;
  ana = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Ana Teste') returning id", [salao])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salao])).rows[0].id;
  const serv = async (nome: string, preco: number) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, 30, $4) returning id", [salao, cat, nome, preco])).rows[0].id;
  corte = await serv("Corte", 10000);
  escova = await serv("Escova", 5000);
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salao])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Fechar a comanda leva os pagamentos para o mesmo dia", () => {
  it("pagou hoje, reabriu e fechou com ontem: o pagamento também vai para ontem", async () => {
    const c = await abrir();
    await db.query("select public.registrar_pagamento($1, 'pix', 10000, 1, null, null)", [c]);
    expect(await dias(c)).toEqual({ comanda: hoje, pagamentos: [hoje] });
    await como(recep);
    await db.query("select public.reabrir_comanda($1, 'acertar o dia')", [c]);
    await db.query("select public.fechar_comanda($1, $2::date)", [c, ontem]);
    expect(await dias(c)).toEqual({ comanda: ontem, pagamentos: [ontem] });
  });

  it("pagamento em parte num dia e o resto com outro dia: tudo fica no dia em que fechou", async () => {
    const c = await abrir();
    await db.query("select public.registrar_pagamento($1, 'dinheiro', 4000, 1, null, null)", [c]);
    await db.query("select public.registrar_pagamento($1, 'pix', 6000, 1, null, $2::date)", [c, ontem]);
    expect(await dias(c)).toEqual({ comanda: ontem, pagamentos: [ontem, ontem] });
  });

  it("não fecha se recebeu mais do que o total (serviço ficou mais barato depois de pago)", async () => {
    const c = await abrir();
    await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [c, escova, ana]);
    await db.query("select public.registrar_pagamento($1, 'pix', 15000, 1, null, null)", [c]);
    await db.query("select public.reabrir_comanda($1, 'tirar a escova')", [c]);
    await comoAdmin();
    const escovaItem = (await db.query("select id from public.comanda_itens where comanda_id = $1 and servico_id = $2", [c, escova])).rows[0].id;
    await como(recep);
    await db.query("select public.remover_item_comanda($1, 'não fez a escova')", [escovaItem]);
    const e = await deveFalhar("select public.fechar_comanda($1, null)", [c]);
    expect(e.message).toMatch(/recebeu R\$ 50,00 a mais/);
  });
});
