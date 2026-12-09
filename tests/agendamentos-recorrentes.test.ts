/**
 * Agendamentos que se repetem (pedido e decisões da dona, 08/12/2026).
 * - Datas: toda semana, a cada 15 dias, todo mês (a cada 4 semanas), até a data final, no máximo 6 meses.
 * - No banco: só as datas escolhidas viram agendamentos, ligados na mesma série; datas fora da regra são recusadas;
 *   "este e os próximos" exclui só os que ainda vão acontecer; isolamento entre salões.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dataLimite, datasDaRepeticao } from "@/lib/recorrencia";
import { novaConexao } from "./apoio/banco";

describe("Datas da repetição", () => {
  it("toda semana até a data final (inclusive)", () => {
    expect(datasDaRepeticao("2026-12-08", "semanal", "2026-12-29")).toEqual(["2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"]);
  });

  it("a cada 15 dias mantém o dia da semana (14 dias)", () => {
    expect(datasDaRepeticao("2026-12-08", "quinzenal", "2027-01-10")).toEqual(["2026-12-08", "2026-12-22", "2027-01-05"]);
  });

  it("todo mês = a cada 4 semanas", () => {
    expect(datasDaRepeticao("2026-12-08", "mensal", "2027-03-01")).toEqual(["2026-12-08", "2027-01-05", "2027-02-02"]);
  });

  it("nunca passa de 6 meses, mesmo com data final mais longe", () => {
    const d = datasDaRepeticao("2026-12-08", "semanal", "2028-01-01");
    expect(d.at(-1)! <= dataLimite("2026-12-08")).toBe(true);
    expect(d).toHaveLength(27);
  });

  it("data final antes do primeiro dia: só o primeiro dia", () => {
    expect(datasDaRepeticao("2026-12-08", "semanal", "2026-12-01")).toEqual(["2026-12-08"]);
  });
});

describe("Repetição no banco", () => {
  const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();
  let donoA = "", donoB = "", recepcaoA = "", anaUser = "", biaUser = "";
  let salaoA = "", ana = "", bia = "", corte = "", cliente = "";
  let base = "";
  let serie = "";
  let agendamentos: string[] = [];
  const somar = (d: string, n: number) => {
    const x = new Date(`${d}T12:00:00Z`);
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const itens = (prof: string) => JSON.stringify([{ servico_id: corte, profissional_id: prof, inicio: `${base}T10:00:00-03:00` }]);
  const criar = "select public.criar_agendamentos_recorrentes($1, $2, $3::jsonb, $4, $5::date[]) as r";

  beforeAll(async () => {
    await db.connect();
    await db.query("begin");
    donoA = await criarUsuario();
    donoB = await criarUsuario();
    recepcaoA = await criarUsuario();
    anaUser = await criarUsuario();
    biaUser = await criarUsuario();
    salaoA = await criarSalao(donoA, "Salão A");
    await criarSalao(donoB, "Salão B");
    await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
    await colocarNaEquipe(salaoA, anaUser, "profissional");
    await colocarNaEquipe(salaoA, biaUser, "profissional");
    await comoAdmin();
    const prof = async (nome: string, user: string) =>
      (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, $2, 'profissional', $3) returning id", [salaoA, nome, user])).rows[0].id;
    ana = await prof("Ana", anaUser);
    bia = await prof("Bia", biaUser);
    const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
    corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 45, 9000) returning id", [salaoA, cat]))
      .rows[0].id;
    cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Teste') returning id", [salaoA])).rows[0].id;
    base = (await db.query("select (privado.hoje_brasilia() + 1)::text as d")).rows[0].d;
  });

  afterAll(async () => {
    await db.query("rollback");
    await db.end();
  });

  it("recusa datas fora da regra, sem o primeiro dia, repetidas ou além de 6 meses", async () => {
    await como(recepcaoA);
    await deveFalhar(criar, [salaoA, cliente, itens(ana), "semanal", `{${base},${somar(base, 8)}}`]); // não é múltiplo de 7
    await deveFalhar(criar, [salaoA, cliente, itens(ana), "semanal", `{${somar(base, 7)}}`]); // sem o primeiro dia
    await deveFalhar(criar, [salaoA, cliente, itens(ana), "semanal", `{${base},${base}}`]);
    await deveFalhar(criar, [salaoA, cliente, itens(ana), "semanal", `{${base},${somar(base, 189)}}`]);
    await deveFalhar(criar, [salaoA, cliente, itens(ana), "anual", `{${base}}`]);
  });

  it("outro salão e profissional na agenda de outra pessoa não marcam", async () => {
    await como(donoB);
    await deveFalhar(criar, [salaoA, cliente, itens(ana), "semanal", `{${base}}`]);
    await como(anaUser);
    await deveFalhar(criar, [salaoA, cliente, itens(bia), "semanal", `{${base}}`]);
  });

  it("marca só as datas escolhidas (pulando uma), no mesmo horário, na mesma série", async () => {
    await como(recepcaoA);
    const datas = [base, somar(base, 7), somar(base, 21)]; // pulou a 3ª semana (a pessoa não quis marcar)
    const r = (await db.query(criar, [salaoA, cliente, itens(ana), "semanal", `{${datas.join(",")}}`])).rows[0].r;
    serie = r.serie_id;
    agendamentos = r.agendamentos;
    expect(agendamentos).toHaveLength(3);
    await comoAdmin();
    const linhas = (
      await db.query(
        `select a.serie_id, a.repeticao, to_char(i.inicio at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') as quando, i.preco_centavos::int as preco
         from public.agendamentos a join public.agendamento_itens i on i.agendamento_id = a.id
         where a.serie_id = $1 order by i.inicio`,
        [serie],
      )
    ).rows;
    expect(linhas.map((l) => l.quando)).toEqual(datas.map((d) => `${d} 10:00`));
    expect(linhas.every((l) => l.repeticao === "semanal" && l.preco === 9000)).toBe(true);
  });

  it("excluir este e os próximos: os anteriores e os já atendidos ficam", async () => {
    await comoAdmin();
    await db.query("update public.agendamentos set situacao = 'concluido' where id = $1", [agendamentos[2]]); // o último já foi atendido (simulação)
    await como(donoB);
    await deveFalhar("select public.excluir_serie_a_partir($1, 'outro')", [agendamentos[1]]);
    await como(recepcaoA);
    const qtd = (await db.query("select public.excluir_serie_a_partir($1, 'cliente_desmarcou') as n", [agendamentos[1]])).rows[0].n;
    expect(qtd).toBe(1);
    await comoAdmin();
    const s = (await db.query("select id, situacao from public.agendamentos where serie_id = $1", [serie])).rows;
    const por = new Map(s.map((x) => [x.id, x.situacao]));
    expect([por.get(agendamentos[0]), por.get(agendamentos[1]), por.get(agendamentos[2])]).toEqual(["agendado", "cancelado", "concluido"]);
  });

  it("horário sem repetição não usa a exclusão em série", async () => {
    await como(recepcaoA);
    const avulso = (await db.query("select public.criar_agendamento($1, $2, $3::jsonb) as id", [salaoA, cliente, itens(bia)])).rows[0].id;
    await deveFalhar("select public.excluir_serie_a_partir($1, 'outro')", [avulso]);
  });

  it("isolamento: outro salão não vê os horários da série", async () => {
    await como(donoB);
    expect((await db.query("select count(*)::int as n from public.agendamentos where serie_id = $1", [serie])).rows[0].n).toBe(0);
  });
});
