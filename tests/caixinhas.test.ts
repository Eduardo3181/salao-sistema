/**
 * Caixinha (decisões da dona, 07/12/2026): lançada na comanda ANTES de receber, só com "para quem" e
 * "quanto"; entra no total da comanda; não é venda do salão. Quando a comanda fecha, a caixinha ganha a
 * regra do salão (quem paga a taxa do cartão, proporcional ao que foi pago no cartão, e como repassa).
 * Padrão: o salão paga a taxa e a caixinha vai junto com a comissão. Isolamento entre salões.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", daniUser = "";
let salaoA = "", ana = "", bia = "", dani = "", corte = "", cliente = "", hoje = "";

const registrar = "select public.registrar_caixinha($1, $2, $3) as id";
const remover = "select public.remover_caixinha($1, $2)";
const receber = "select public.registrar_pagamento($1, $2, $3, 1, null) as r";

async function comanda(valor = 10000) {
  await como(recepcaoA);
  const id = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cliente])).rows[0].id as string;
  await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, $4, 0)", [id, corte, ana, valor]);
  return id;
}
async function config(taxa: "salao" | "profissional", repasse: "comissao" | "caixa") {
  await comoAdmin();
  await db.query(
    `insert into public.configuracao_comissao (salao_id, caixinha_taxa, caixinha_repasse) values ($1, $2, $3)
     on conflict (salao_id) do update set caixinha_taxa = excluded.caixinha_taxa, caixinha_repasse = excluded.caixinha_repasse`,
    [salaoA, taxa, repasse],
  );
}
const linhasDe = async (caixinha: string) => {
  await comoAdmin();
  return (await db.query("select profissional_id, papel, valor_centavos::int as v, pagamento_id from public.comissoes where caixinha_id = $1 order by criado_em, valor_centavos desc", [caixinha])).rows;
};
const caixinha = async (id: string) => {
  await comoAdmin();
  return (await db.query("select valor_centavos::int as valor, taxa_centavos::int as taxa, repasse_centavos::int as repasse, quem_paga_taxa, repasse as modo from public.caixinhas where id = $1", [id])).rows[0];
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  daniUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await comoAdmin();
  await db.query("insert into public.usuarios_salao (salao_id, user_id, perfil) values ($1, $2, 'assistente')", [salaoA, daniUser]);
  hoje = (await db.query("select ((now() at time zone 'America/Sao_Paulo')::date)::text as d")).rows[0].d;
  const prof = async (nome: string, tipo: string, user: string | null) =>
    (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, $2, $3, $4) returning id", [salaoA, nome, tipo, user])).rows[0].id;
  ana = await prof("Ana", "profissional", anaUser);
  bia = await prof("Bia", "profissional", null);
  dani = await prof("Dani", "assistente", daniUser);
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 45, 10000) returning id", [salaoA, cat])).rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Maria Fictícia') returning id", [salaoA])).rows[0].id;
  await db.query("insert into public.taxas_cartao (salao_id, forma, parcelas, taxa_centesimos) values ($1, 'credito_vista', 1, 300)", [salaoA]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Padrão: o salão paga a taxa e a caixinha vai junto com a comissão", () => {
  let c = "", cx = "";
  it("lançar só com pessoa e valor: entra no total da comanda", async () => {
    c = await comanda();
    cx = (await db.query(registrar, [c, ana, 2000])).rows[0].id;
    const r = (await db.query("select public.resumo_comanda($1) as r", [c])).rows[0].r;
    expect([r.total_centavos, r.falta_centavos]).toEqual([12000, 12000]);
    // enquanto a comanda está aberta, ainda não tem regra nem lançamento no extrato
    expect(await caixinha(cx)).toEqual({ valor: 2000, taxa: 0, repasse: null, quem_paga_taxa: null, modo: null });
    expect(await linhasDe(cx)).toEqual([]);
  });

  it("caixinha para a assistente entra como assistente", async () => {
    await como(recepcaoA);
    await db.query(registrar, [c, dani, 1000]);
  });

  it("pagando tudo no crédito, a comanda fecha e a Ana recebe os R$ 20 inteiros no extrato", async () => {
    await como(recepcaoA);
    const r = (await db.query(receber, [c, "credito_vista", 13000])).rows[0].r;
    expect(r.fechou).toBe(true);
    // taxa do cartão: 3% de R$ 130 = R$ 3,90; a parte da caixinha da Ana (20 de 130) = R$ 0,60, paga pelo salão
    expect(await caixinha(cx)).toEqual({ valor: 2000, taxa: 60, repasse: 2000, quem_paga_taxa: "salao", modo: "comissao" });
    expect(await linhasDe(cx)).toEqual([{ profissional_id: ana, papel: "profissional", v: 2000, pagamento_id: null }]);
    await comoAdmin();
    const dani1 = (await db.query("select papel, valor_centavos::int as v from public.comissoes where profissional_id = $1", [dani])).rows;
    expect(dani1).toEqual([{ papel: "assistente", v: 1000 }]);
  });

  it("aparece no extrato da Ana como \"Caixinha\" (ela vê o próprio)", async () => {
    await como(anaUser);
    const { rows } = await db.query("select item_nome, valor_centavos::int as v from public.extrato_comissoes($1, $2, now() - interval '1 day', now() + interval '1 day') where item_nome = 'Caixinha'", [salaoA, ana]);
    expect(rows).toEqual([{ item_nome: "Caixinha", v: 2000 }]);
  });

  it("comanda fechada: não lança nem remove caixinha", async () => {
    await como(recepcaoA);
    await deveFalhar(registrar, [c, ana, 500]);
    await deveFalhar(remover, [cx, "lançada errado"]);
  });

  it("reabrir desfaz o lançamento; fechar de novo lança outra vez (sem duplicar)", async () => {
    await como(recepcaoA);
    await db.query("select public.reabrir_comanda($1, 'Faltou um item')", [c]);
    expect((await linhasDe(cx)).map((l) => l.v)).toEqual([2000, -2000]);
    expect((await caixinha(cx)).modo).toBeNull();
    await como(recepcaoA);
    await db.query("select public.fechar_comanda($1, null)", [c]);
    expect((await linhasDe(cx)).map((l) => l.v).reduce((a, b) => a + b, 0)).toBe(2000);
  });

  it("é paga junto com a comissão", async () => {
    await como(donoA);
    const { rows } = await db.query("select total_centavos::int as t from public.saldos_comissao_a_pagar($1, $2) where profissional_id = $3", [salaoA, hoje, ana]);
    expect(rows[0].t).toBeGreaterThanOrEqual(2000);
  });
});

describe("O dono escolhe: profissional paga a taxa; repasse pelo caixa", () => {
  it("profissional paga a taxa: recebe a caixinha menos a parte da taxa", async () => {
    await config("profissional", "comissao");
    const c = await comanda();
    const cx = (await db.query(registrar, [c, bia, 2000])).rows[0].id;
    await db.query(receber, [c, "credito_vista", 12000]);
    expect(await caixinha(cx)).toMatchObject({ taxa: 60, repasse: 1940, quem_paga_taxa: "profissional" });
    expect((await linhasDe(cx)).map((l) => l.v)).toEqual([1940]);
  });

  it("pago metade no pix e metade no crédito: taxa só sobre a parte do cartão", async () => {
    const c = await comanda();
    const cx = (await db.query(registrar, [c, bia, 2000])).rows[0].id;
    await db.query(receber, [c, "pix", 6000]);
    await db.query(receber, [c, "credito_vista", 6000]); // taxa 1,80 sobre 120 -> caixinha 0,30
    expect(await caixinha(cx)).toMatchObject({ taxa: 30, repasse: 1970 });
  });

  it("repasse pelo caixa: não vai para o extrato; sai do caixa no dia", async () => {
    await config("salao", "caixa");
    await como(donoA);
    const antes = (await db.query("select public.resumo_caixa($1, $2) as r", [salaoA, hoje])).rows[0].r;
    const c = await comanda();
    const cx = (await db.query(registrar, [c, bia, 1500])).rows[0].id;
    await db.query(receber, [c, "dinheiro", 11500]);
    expect(await linhasDe(cx)).toEqual([]);
    await como(donoA);
    const depois = (await db.query("select public.resumo_caixa($1, $2) as r", [salaoA, hoje])).rows[0].r;
    expect(depois.caixinhas_pagas - antes.caixinhas_pagas).toBe(1500);
    // entraram 115 em dinheiro e saíram 15 de caixinha
    expect(depois.esperado_dinheiro - antes.esperado_dinheiro).toBe(10000);
  });
});

describe("Relatório", () => {
  it("caixinhas entram nas entradas (a cliente pagou junto), aparecem à parte e não são faturamento", async () => {
    await como(donoA);
    const r = (await db.query("select public.relatorio_periodo($1, $2, $2) as r", [salaoA, hoje])).rows[0].r;
    expect(r.caixinhas.total).toBe(2000 + 1000 + 2000 + 2000 + 1500);
    expect(r.resultado.caixinhas_recebidas).toBe(8500);
    expect(r.resultado.caixinhas_pagas_caixa).toBe(1500);
    // faturamento por profissional: só serviços (4 comandas de R$ 100)
    const totalVendas = r.por_profissional.reduce((a: number, x: { total: number }) => a + Number(x.total), 0);
    expect(totalVendas).toBe(40000);
  });
});

describe("Remover e permissões", () => {
  it("remover com motivo (comanda aberta): sai do total", async () => {
    await config("salao", "comissao");
    const c = await comanda();
    const cx = (await db.query(registrar, [c, bia, 800])).rows[0].id;
    await deveFalhar(remover, [cx, ""]);
    await db.query(remover, [cx, "Lançada na pessoa errada"]);
    const r = (await db.query("select public.resumo_comanda($1) as r", [c])).rows[0].r;
    expect(r.total_centavos).toBe(10000);
    await deveFalhar(remover, [cx, "de novo"]);
  });

  it("não remove se a cliente já pagou contando com ela", async () => {
    const c = await comanda();
    const cx = (await db.query(registrar, [c, bia, 800])).rows[0].id;
    await db.query(receber, [c, "pix", 10500]);
    await deveFalhar(remover, [cx, "Lançada errado"]);
  });

  it("profissional (sem a chave de receber), assistente e outro salão não lançam caixinha", async () => {
    const c = await comanda();
    await como(anaUser);
    await deveFalhar(registrar, [c, ana, 1000]);
    await como(daniUser);
    await deveFalhar(registrar, [c, dani, 1000]);
    await como(donoB);
    await deveFalhar(registrar, [c, ana, 1000]);
  });

  it("valor e pessoa inválidos são recusados", async () => {
    const c = await comanda();
    await deveFalhar(registrar, [c, ana, 0]);
    await comoAdmin();
    const outra = (await db.query("select id from public.profissionais where salao_id <> $1 limit 1", [salaoA])).rows[0]?.id;
    if (outra) {
      await como(recepcaoA);
      await deveFalhar(registrar, [c, outra, 1000]);
    }
  });

  it("cada um vê só as próprias caixinhas; outro salão não vê nenhuma", async () => {
    await como(anaUser);
    const daAna = (await db.query("select distinct profissional_id from public.caixinhas")).rows.map((r) => r.profissional_id);
    expect(daAna).toEqual([ana]);
    await como(donoB);
    expect((await db.query("select id from public.caixinhas")).rows).toEqual([]);
    await como(recepcaoA);
    expect((await db.query("select id from public.caixinhas")).rows.length).toBeGreaterThan(3);
  });
});
