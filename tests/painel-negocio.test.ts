/**
 * Painel do negócio (pedido da dona, 08/12/2026): só o dono; faturamento pela data do atendimento.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", salaoA = "";
let ana = "", bia = "", corte = "", escova = "", maria = "", joana = "";
// mês de referência: um mês fixo no passado, para o teste não depender de hoje
const MES = "2026-06-01";

async function atendimento(cliente: string, itens: [string, string, number][], quando: string) {
  await como(recepcaoA);
  const c = (await db.query("select public.abrir_comanda($1, $2, null) as id", [salaoA, cliente])).rows[0].id;
  let total = 0;
  for (const [servico, prof, preco] of itens) {
    await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3, 1, $4, 0)", [c, servico, prof, preco]);
    total += preco;
  }
  await db.query("select public.registrar_pagamento($1, 'pix', $2, 1, null)", [c, total]);
  const sit = (await db.query("select situacao from public.comandas where id = $1", [c])).rows[0].situacao;
  if (sit !== "fechada") await db.query("select public.fechar_comanda($1, null)", [c]);
  await comoAdmin();
  await db.query("update public.comandas set aberta_em = $2::timestamptz where id = $1", [c, quando]);
  await db.query("update public.pagamentos set data_lancamento = ($2::timestamptz at time zone 'America/Sao_Paulo')::date where comanda_id = $1", [c, quando]);
}

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2) returning id", [salaoA, anaUser])).rows[0].id;
  bia = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Bia', 'profissional') returning id", [salaoA])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 60, 10000) returning id", [salaoA, cat])).rows[0].id;
  escova = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Escova', 60, 5000) returning id", [salaoA, cat])).rows[0].id;
  maria = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Maria Fictícia') returning id", [salaoA])).rows[0].id;
  joana = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Joana Fictícia') returning id", [salaoA])).rows[0].id;

  // maio: Maria (corte com Ana)
  await atendimento(maria, [[corte, ana, 10000]], "2026-05-12T14:00:00-03:00");
  // junho: Maria volta (corte + escova), Joana é nova (escova com Bia)
  await atendimento(maria, [[corte, ana, 10000], [escova, ana, 5000]], "2026-06-02T10:00:00-03:00"); // terça
  await atendimento(joana, [[escova, bia, 5000]], "2026-06-06T15:00:00-03:00"); // sábado
  // atendimento de 1º/07 às 00:30 em Brasília (ainda 30/06? não: é julho) fica fora de junho
  await atendimento(joana, [[escova, bia, 5000]], "2026-07-01T00:30:00-03:00");

  // agenda de junho: 3 horários, 1 falta e 1 cancelado
  for (const [sit, hora] of [["concluido", "10"], ["faltou", "11"], ["cancelado", "16"]] as const) {
    const ag = (await db.query("insert into public.agendamentos (salao_id, cliente_id, situacao, cancelado_em) values ($1, $2, $3::public.situacao_agendamento, case when $3::text = 'cancelado' then now() end) returning id", [salaoA, maria, sit])).rows[0].id;
    await db.query(
      `insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
       values ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + interval '1 hour', 10000)`,
      [salaoA, ag, corte, ana, `2026-06-10T${hora}:00:00-03:00`],
    );
  }
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

const painel = async () => (await db.query("select public.painel_negocio($1, $2::date) as p", [salaoA, MES])).rows[0].p;

describe("Painel do negócio", () => {
  it("12 meses de faturamento pela data do atendimento, com clientes novas", async () => {
    await como(donoA);
    const p = await painel();
    expect(p.mes).toBe("2026-06");
    expect(p.meses).toHaveLength(12);
    expect(p.meses[0].mes).toBe("2025-07");
    expect(p.meses[10]).toEqual({ mes: "2026-05", faturamento: 10000, atendimentos: 1, clientes: 1, novas: 1 });
    expect(p.meses[11]).toEqual({ mes: "2026-06", faturamento: 20000, atendimentos: 2, clientes: 2, novas: 1 });
    expect(p.anterior).toEqual({ faturamento: 10000, atendimentos: 1, clientes: 1 });
  });

  it("dias da semana, horários, faltas e cancelamentos", async () => {
    await como(donoA);
    const p = await painel();
    expect(p.dias_semana).toHaveLength(7);
    expect(p.dias_semana[2]).toEqual({ dia: 2, faturamento: 15000, atendimentos: 1 });
    expect(p.dias_semana[6]).toEqual({ dia: 6, faturamento: 5000, atendimentos: 1 });
    expect(p.horas).toEqual([{ hora: 10, atendimentos: 1 }]);
    expect(p.agenda).toEqual({ marcados: 3, faltas: 1, cancelados: 1 });
  });

  it("por profissional, por serviço (com o mês anterior) e por forma de pagamento", async () => {
    await como(donoA);
    const p = await painel();
    expect(p.profissionais).toEqual([
      { nome: "Ana", faturamento: 15000, atendimentos: 1 },
      { nome: "Bia", faturamento: 5000, atendimentos: 1 },
    ]);
    expect(p.servicos).toEqual([
      { nome: "Corte", tipo: "servico", quantidade: 1, faturamento: 10000, faturamento_anterior: 10000 },
      { nome: "Escova", tipo: "servico", quantidade: 2, faturamento: 10000, faturamento_anterior: 0 },
    ]);
    expect(p.formas).toEqual([{ forma: "pix", total: 20000 }]);
  });

  it("recepção, profissional e outro salão não veem", async () => {
    for (const quem of [recepcaoA, anaUser, donoB]) {
      await como(quem);
      await deveFalhar("select public.painel_negocio($1, $2::date)", [salaoA, MES]);
    }
  });
});
