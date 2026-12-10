/**
 * Uma comanda por cliente no dia (pedido da dona, 04/12/2026): dois agendamentos da mesma cliente
 * no mesmo dia caem na mesma comanda; comandas já separadas podem ser juntadas (dono e recepção).
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", salaoA = "", salaoB = "";
let ana = "", bia = "", corte = "", mao = "", roberta = "", outra = "";

const emDias = (dias: number, hora: string) => {
  const d = new Date(Date.now() + dias * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return `${d}T${hora}:00-03:00`;
};
const abrir = "select public.abrir_comanda($1, $2, $3) as id";
const juntar = "select public.juntar_comandas($1, $2)";
const criar = async (cliente: string, servico: string, prof: string, inicio: string) =>
  (await db.query("select public.criar_agendamento($1, $2, $3::jsonb) as id", [
    salaoA, cliente, JSON.stringify([{ servico_id: servico, profissional_id: prof, inicio }]),
  ])).rows[0].id as string;
const itensAtivos = async (comanda: string) =>
  (await db.query("select servico_id, produto_id, total_centavos::int as total from public.comanda_itens where comanda_id = $1 and removido_em is null", [comanda])).rows;
const resumo = async (comanda: string) => (await db.query("select public.resumo_comanda($1) as r", [comanda])).rows[0].r;

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2) returning id", [salaoA, anaUser])).rows[0].id;
  bia = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Bia', 'profissional') returning id", [salaoA])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Geral') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 60, 9000) returning id", [salaoA, cat])).rows[0].id;
  mao = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Mão', 40, 3500) returning id", [salaoA, cat])).rows[0].id;
  roberta = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Roberta Fictícia') returning id", [salaoA])).rows[0].id;
  outra = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Outra Fictícia') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Dois agendamentos da cliente no mesmo dia: uma comanda só", () => {
  let agCabelo = "", agMao = "", comanda = "";

  it("o segundo agendamento entra na comanda aberta do primeiro", async () => {
    await como(recepcaoA);
    agCabelo = await criar(roberta, corte, ana, emDias(1, "10:00"));
    agMao = await criar(roberta, mao, bia, emDias(1, "15:00"));
    comanda = (await db.query(abrir, [salaoA, roberta, agCabelo])).rows[0].id;
    expect((await db.query(abrir, [salaoA, roberta, agMao])).rows[0].id).toBe(comanda);
    expect((await itensAtivos(comanda)).map((i) => i.total).sort()).toEqual([3500, 9000]);
    expect((await resumo(comanda)).total_centavos).toBe(12500);
  });

  it("abrir de novo qualquer um dos dois devolve a mesma comanda, sem repetir serviço", async () => {
    await como(donoA);
    expect((await db.query(abrir, [salaoA, roberta, agMao])).rows[0].id).toBe(comanda);
    expect((await db.query(abrir, [salaoA, roberta, agCabelo])).rows[0].id).toBe(comanda);
    expect((await itensAtivos(comanda)).length).toBe(2);
  });

  it("marcar Concluído no segundo também junta", async () => {
    await como(recepcaoA);
    const agEscova = await criar(roberta, corte, ana, emDias(1, "17:00"));
    await db.query("select public.mudar_situacao_agendamento($1, 'concluido')", [agEscova]);
    expect((await itensAtivos(comanda)).length).toBe(3);
  });

  it("outro dia ou outra cliente: comanda separada", async () => {
    await como(recepcaoA);
    const agOutroDia = await criar(roberta, mao, bia, emDias(2, "10:00"));
    const agOutra = await criar(outra, mao, bia, emDias(1, "11:00"));
    const c1 = (await db.query(abrir, [salaoA, roberta, agOutroDia])).rows[0].id;
    const c2 = (await db.query(abrir, [salaoA, outra, agOutra])).rows[0].id;
    expect(c1).not.toBe(comanda);
    expect(c2).not.toBe(comanda);
  });

  it("comanda já fechada não recebe serviço novo: abre outra", async () => {
    await como(recepcaoA);
    await db.query("select public.registrar_pagamento($1, 'pix', 21500, 1, null)", [comanda]);
    expect((await db.query("select situacao from public.comandas where id = $1", [comanda])).rows[0].situacao).toBe("fechada");
    const agTarde = await criar(roberta, mao, bia, emDias(1, "19:00"));
    expect((await db.query(abrir, [salaoA, roberta, agTarde])).rows[0].id).not.toBe(comanda);
  });
});

describe("Juntar comandas já separadas", () => {
  let destino = "", origem = "";

  beforeAll(async () => {
    await como(recepcaoA);
    destino = (await db.query(abrir, [salaoA, outra, null])).rows[0].id;
    origem = (await db.query(abrir, [salaoA, outra, null])).rows[0].id;
    await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [destino, corte, ana]);
    await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, null, 0)", [origem, mao, bia]);
    await db.query("select public.definir_desconto_comanda($1, 500)", [origem]);
    await db.query("select public.registrar_pagamento($1, 'dinheiro', 1000, 1, null)", [origem]);
  });

  it("a profissional, outro salão e comandas de clientes diferentes não juntam", async () => {
    await como(anaUser);
    await deveFalhar(juntar, [destino, origem]);
    await como(donoB);
    await deveFalhar(juntar, [destino, origem]);
    await como(recepcaoA);
    await deveFalhar(juntar, [destino, destino]);
    const deRoberta = (await db.query(abrir, [salaoA, roberta, null])).rows[0].id;
    await deveFalhar(juntar, [destino, deRoberta]);
    void salaoB;
  });

  it("a recepção junta: itens, pagamento e desconto passam; a outra fica cancelada com motivo", async () => {
    await como(recepcaoA);
    await db.query(juntar, [destino, origem]);
    const r = await resumo(destino);
    expect(r.total_centavos).toBe(9000 + 3500 - 500);
    expect(r.pago_centavos).toBe(1000);
    expect(r.falta_centavos).toBe(11000);
    await comoAdmin();
    const o = (await db.query("select situacao, motivo_cancelamento, desconto_centavos::int as d from public.comandas where id = $1", [origem])).rows[0];
    expect(o).toEqual({ situacao: "cancelada", motivo_cancelamento: "Juntada com outra comanda", d: 0 });
    expect((await db.query("select count(*)::int as n from public.comanda_itens where comanda_id = $1", [origem])).rows[0].n).toBe(0);
  });

  it("comanda cancelada ou fechada não se junta", async () => {
    await como(recepcaoA);
    await deveFalhar(juntar, [destino, origem]);
  });

  it("fica no Registro de atividades", async () => {
    await comoAdmin();
    const { rows } = await db.query(
      "select entidade from public.audit_log where salao_id = $1 and acao = 'update' and antes->>'comanda_id' = $2 and depois->>'comanda_id' = $3",
      [salaoA, origem, destino],
    );
    expect(rows.map((x) => x.entidade).sort()).toEqual(["comanda_itens", "pagamentos"]);
  });
});

describe("Abrir pela agenda de uma profissional já traz os serviços da outra (problema relatado em 10/12/2026)", () => {
  it("recepção abre pelo cabelo: a unha do mesmo dia entra junto; cancelado não entra", async () => {
    await como(recepcaoA);
    const agCabelo = await criar(outra, corte, ana, emDias(3, "11:00"));
    const agUnha = await criar(outra, mao, bia, emDias(3, "11:00"));
    const agCancelado = await criar(outra, mao, bia, emDias(3, "16:00"));
    await db.query("select public.mudar_situacao_agendamento($1, 'cancelado', 'outro')", [agCancelado]);
    const c = (await db.query(abrir, [salaoA, outra, agCabelo])).rows[0].id;
    expect((await itensAtivos(c)).map((i) => i.total).sort()).toEqual([3500, 9000]);
    // abrir pela unha depois: mesma comanda, sem repetir
    expect((await db.query(abrir, [salaoA, outra, agUnha])).rows[0].id).toBe(c);
    expect((await itensAtivos(c)).length).toBe(2);
  });

  it("profissional abre só o dela; quando o dono abre a tela, o resto do dia entra", async () => {
    await como(recepcaoA);
    const agCabelo = await criar(outra, corte, ana, emDias(4, "11:00"));
    await criar(outra, mao, bia, emDias(4, "11:00"));
    await como(anaUser);
    const c = (await db.query(abrir, [salaoA, outra, agCabelo])).rows[0].id;
    await comoAdmin();
    expect((await itensAtivos(c)).length).toBe(1);
    await como(donoA);
    expect((await db.query(abrir, [salaoA, outra, agCabelo])).rows[0].id).toBe(c);
    expect((await itensAtivos(c)).map((i) => i.total).sort()).toEqual([3500, 9000]);
  });

  it("serviço excluído da comanda não volta sozinho", async () => {
    await como(recepcaoA);
    const agCabelo = await criar(outra, corte, ana, emDias(5, "11:00"));
    await criar(outra, mao, bia, emDias(5, "11:00"));
    const c = (await db.query(abrir, [salaoA, outra, agCabelo])).rows[0].id;
    await comoAdmin();
    await db.query("update public.comanda_itens set removido_em = now(), motivo_remocao = 'teste' where comanda_id = $1 and total_centavos = 3500", [c]);
    await como(recepcaoA);
    await db.query(abrir, [salaoA, outra, agCabelo]);
    expect((await itensAtivos(c)).length).toBe(1);
  });

  it("isolamento: dono de outro salão não abre comanda com os horários do salão A", async () => {
    await como(recepcaoA);
    const ag = await criar(outra, corte, ana, emDias(6, "11:00"));
    await como(donoB);
    await deveFalhar(abrir, [salaoA, outra, ag]);
    await deveFalhar(abrir, [salaoB, outra, ag]);
  });
});
