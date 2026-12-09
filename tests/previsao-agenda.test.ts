/**
 * Previsão da agenda no Painel do negócio (pedido da dona, 08/12/2026).
 * - Agrupamento por dia, semana e mês (módulo puro).
 * - No banco: só o dono vê; conta só horários futuros que não foram cancelados nem faltaram; isolamento.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agruparPrevisao, somarDias } from "@/lib/previsao";
import { novaConexao } from "./apoio/banco";

describe("Agrupar a previsão", () => {
  // 08/12/2026 é uma terça-feira
  const hoje = "2026-12-08";
  const dias = [
    { dia: "2026-12-08", valor: 9000, servicos: 1, clientes: 1 },
    { dia: "2026-12-09", valor: 3500, servicos: 1, clientes: 1 },
    { dia: "2026-12-14", valor: 10000, servicos: 2, clientes: 2 }, // segunda da semana seguinte
    { dia: "2027-01-06", valor: 5000, servicos: 1, clientes: 1 }, // 30º dia
    { dia: "2027-01-07", valor: 7000, servicos: 1, clientes: 1 }, // fora dos 30 dias
    { dia: "2026-12-07", valor: 7000, servicos: 1, clientes: 1 }, // ontem: fora
  ];
  const p = agruparPrevisao(dias, hoje);

  it("próximos 7 dias, com zeros nos dias sem horário", () => {
    expect(p.porDia.map((d) => [d.rotulo, d.valor])).toEqual([
      ["Hoje", 9000],
      ["Amanhã", 3500],
      ["qui 10/12", 0],
      ["sex 11/12", 0],
      ["sáb 12/12", 0],
      ["dom 13/12", 0],
      ["seg 14/12", 10000],
    ]);
  });

  it("semanas de segunda a domingo, a primeira começando hoje e a última no 30º dia", () => {
    expect(p.porSemana[0]).toMatchObject({ rotulo: "Esta semana", de: "2026-12-08", ate: "2026-12-13", valor: 12500, servicos: 2 });
    expect(p.porSemana[1]).toMatchObject({ rotulo: "Próxima semana", de: "2026-12-14", ate: "2026-12-20", valor: 10000 });
    expect(p.porSemana.at(-1)).toMatchObject({ ate: "2027-01-06", valor: 5000 });
    expect(p.porSemana.reduce((s, w) => s + w.valor, 0)).toBe(p.total);
  });

  it("por mês: até o fim do mês atual e o pedaço do mês seguinte; total só dos 30 dias", () => {
    expect(p.porMes).toEqual([
      { rotulo: "Até o fim de dezembro", valor: 22500, servicos: 4 },
      { rotulo: "Janeiro (até 06/01)", valor: 5000, servicos: 1 },
    ]);
    expect(p.total).toBe(27500);
    expect(p.totalServicos).toBe(5);
  });

  it("sem nada marcado: zeros e o mês atual aparece", () => {
    const v = agruparPrevisao([], hoje);
    expect(v.total).toBe(0);
    expect(v.porMes).toEqual([{ rotulo: "Até o fim de dezembro", valor: 0, servicos: 0 }]);
    expect(v.porDia).toHaveLength(7);
  });

  it("somarDias atravessa o fim do ano", () => {
    expect(somarDias("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("previsao_agenda no banco", () => {
  const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();
  let donoA = "", donoB = "", recepcaoA = "", salaoA = "";
  let ana = "", corte = "", mao = "", cliente = "";
  const previsao = async () => (await db.query("select public.previsao_agenda($1) as r", [salaoA])).rows[0].r;

  beforeAll(async () => {
    await db.connect();
    await db.query("begin");
    donoA = await criarUsuario();
    donoB = await criarUsuario();
    recepcaoA = await criarUsuario();
    salaoA = await criarSalao(donoA, "Salão A");
    await criarSalao(donoB, "Salão B");
    await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
    await comoAdmin();
    ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Ana', 'profissional') returning id", [salaoA])).rows[0].id;
    const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
    const serv = async (nome: string, preco: number) =>
      (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, 60, $4) returning id", [salaoA, cat, nome, preco]))
        .rows[0].id;
    corte = await serv("Corte", 9000);
    mao = await serv("Mão", 3500);
    cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Teste') returning id", [salaoA])).rows[0].id;
    const amanha = (await db.query("select (privado.hoje_brasilia() + 1)::text as d")).rows[0].d;
    const depois = (await db.query("select (privado.hoje_brasilia() + 5)::text as d")).rows[0].d;
    const longe = (await db.query("select (privado.hoje_brasilia() + 40)::text as d")).rows[0].d;

    await como(recepcaoA);
    const criar = (servico: string, dia: string, hora: string) =>
      db.query("select public.criar_agendamento($1, $2, $3::jsonb) as id", [
        salaoA,
        cliente,
        JSON.stringify([{ servico_id: servico, profissional_id: ana, inicio: `${dia}T${hora}:00-03:00` }]),
      ]);
    await criar(corte, amanha, "10:00");
    await criar(mao, amanha, "14:00");
    await criar(corte, depois, "10:00");
    await criar(corte, longe, "10:00"); // fora dos 30 dias
    const cancelado = (await criar(mao, depois, "15:00")).rows[0].id;
    await comoAdmin();
    await db.query("update public.agendamentos set situacao = 'cancelado', cancelado_em = now() where id = $1", [cancelado]);
  });

  afterAll(async () => {
    await db.query("rollback");
    await db.end();
  });

  it("só o dono vê", async () => {
    await como(recepcaoA);
    await deveFalhar("select public.previsao_agenda($1)", [salaoA]);
    await como(donoB);
    await deveFalhar("select public.previsao_agenda($1)", [salaoA]);
    await como(null);
    await deveFalhar("select public.previsao_agenda($1)", [salaoA]);
  });

  it("soma os horários marcados por dia, sem cancelados e sem passar de 30 dias", async () => {
    await como(donoA);
    const r = await previsao();
    expect(r.dias.map((d: { valor: number; servicos: number; clientes: number }) => [Number(d.valor), Number(d.servicos), Number(d.clientes)])).toEqual([
      [12500, 2, 1],
      [9000, 1, 1],
    ]);
  });
});
