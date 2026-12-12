/**
 * Agendamento online, item 3 (docs/agendamento-online.md, seção 13): serviços de cada profissional,
 * pausa no cadastro do serviço e almoço no horário.
 * Decisão da dona (12/12/2026): todos os serviços começam marcados para todas as profissionais.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let dono = "", recep = "", profUser = "", donoB = "", salao = "", salaoB = "";
let ana = "", carla = "", cat = "", corte = "", escova = "", servB = "";

const servicosDe = async (prof: string) =>
  (
    await db.query(
      "select s.nome, ps.duracao_min as dur, ps.preco_centavos::int as preco from public.profissional_servicos ps join public.servicos s on s.id = ps.servico_id where ps.profissional_id = $1 order by s.nome",
      [prof],
    )
  ).rows;
const salvar = (prof: string, itens: unknown[]) => db.query("select public.salvar_servicos_profissional($1, $2::jsonb) as n", [prof, JSON.stringify(itens)]);

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  dono = await criarUsuario();
  recep = await criarUsuario();
  profUser = await criarUsuario();
  donoB = await criarUsuario();
  salao = await criarSalao(dono, "Salão Serviços");
  salaoB = await criarSalao(donoB, "Outro Salão");
  await colocarNaEquipe(salao, recep, "recepcao");
  await colocarNaEquipe(salao, profUser, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Ana Teste') returning id", [salao])).rows[0].id;
  carla = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Carla Assistente', 'assistente') returning id", [salao])).rows[0].id;
  cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salao])).rows[0].id;
  const novo = async (s: string, nome: string, c: string) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, 30, 5000) returning id", [s, c, nome])).rows[0]
      .id as string;
  corte = await novo(salao, "Corte", cat);
  escova = await novo(salao, "Escova", cat);
  const catB = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoB])).rows[0].id;
  servB = await novo(salaoB, "Corte do outro salão", catB);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Todos os serviços começam marcados", () => {
  it("serviço novo entra para todas as profissionais; assistente não", async () => {
    await comoAdmin();
    expect((await servicosDe(ana)).map((x) => x.nome)).toEqual(["Corte", "Escova"]);
    expect(await servicosDe(carla)).toEqual([]);
  });

  it("profissional nova já sai fazendo todos; assistente que vira profissional também", async () => {
    await comoAdmin();
    const bia = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Bia Teste') returning id", [salao])).rows[0].id;
    expect((await servicosDe(bia)).map((x) => x.nome)).toEqual(["Corte", "Escova"]);
    await db.query("savepoint vira");
    await db.query("update public.profissionais set tipo = 'profissional' where id = $1", [carla]);
    expect((await servicosDe(carla)).map((x) => x.nome)).toEqual(["Corte", "Escova"]);
    await db.query("rollback to savepoint vira");
  });

  it("marcações automáticas não enchem o registro de atividades", async () => {
    await comoAdmin();
    expect((await db.query("select count(*)::int n from public.audit_log where salao_id = $1 and entidade = 'profissional_servicos'", [salao])).rows[0].n).toBe(0);
  });
});

describe("Salvar os serviços de uma profissional", () => {
  it("só o dono do salão salva", async () => {
    for (const quem of [recep, profUser, donoB]) {
      await como(quem);
      await deveFalhar("select public.salvar_servicos_profissional($1, $2::jsonb)", [ana, "[]"]);
    }
  });

  it("desmarca o que não veio e grava duração e preço próprios; uma linha no registro", async () => {
    await como(dono);
    expect((await salvar(ana, [{ servico_id: corte, duracao_min: 45, preco_centavos: 7000 }])).rows[0].n).toBe(1);
    await comoAdmin();
    expect(await servicosDe(ana)).toEqual([{ nome: "Corte", dur: 45, preco: 7000 }]);
    const log = (await db.query("select acao, antes, depois from public.audit_log where salao_id = $1 and entidade = 'profissional_servicos'", [salao])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].antes.servicos).toHaveLength(2);
    expect(log[0].depois.servicos).toHaveLength(1);

    await como(dono);
    await salvar(ana, [{ servico_id: corte, duracao_min: null, preco_centavos: null }, { servico_id: escova }]);
    await comoAdmin();
    expect(await servicosDe(ana)).toEqual([
      { nome: "Corte", dur: null, preco: null },
      { nome: "Escova", dur: null, preco: null },
    ]);
  });

  it("salvar igual não grava registro de novo", async () => {
    await comoAdmin();
    const antes = (await db.query("select count(*)::int n from public.audit_log where salao_id = $1 and entidade = 'profissional_servicos'", [salao])).rows[0].n;
    await como(dono);
    await salvar(ana, [{ servico_id: corte }, { servico_id: escova }]);
    await comoAdmin();
    expect((await db.query("select count(*)::int n from public.audit_log where salao_id = $1 and entidade = 'profissional_servicos'", [salao])).rows[0].n).toBe(antes);
  });

  it("recusa serviço de outro salão, assistente e duração fora do permitido", async () => {
    await como(dono);
    await deveFalhar("select public.salvar_servicos_profissional($1, $2::jsonb)", [ana, JSON.stringify([{ servico_id: servB }])]);
    await deveFalhar("select public.salvar_servicos_profissional($1, $2::jsonb)", [carla, JSON.stringify([{ servico_id: corte }])]);
    await deveFalhar("select public.salvar_servicos_profissional($1, $2::jsonb)", [ana, JSON.stringify([{ servico_id: corte, duracao_min: 1 }])]);
  });

  it("outro salão não vê a lista de serviços das profissionais deste", async () => {
    await como(donoB);
    expect((await db.query("select count(*)::int n from public.profissional_servicos where salao_id = $1", [salao])).rows[0].n).toBe(0);
  });
});

describe("Cadastro: pausa do serviço e almoço", () => {
  it("dono grava a pausa; a pausa precisa terminar antes do fim do serviço", async () => {
    await como(dono);
    await db.query("update public.servicos set duracao_min = 120, espera_apos_min = 30, duracao_espera_min = 35 where id = $1", [escova]);
    await deveFalhar("update public.servicos set espera_apos_min = 60, duracao_espera_min = 60 where id = $1", [escova]); // 60+60 = 120: sem finalização
    await deveFalhar("update public.servicos set espera_apos_min = 0, duracao_espera_min = 30 where id = $1", [escova]);
    await como(recep);
    const r = await db.query("update public.servicos set duracao_espera_min = 0, espera_apos_min = 0 where id = $1 returning id", [escova]);
    expect(r.rowCount).toBe(0); // recepção não altera serviço
  });

  it("almoço tem que ficar dentro do horário do dia", async () => {
    await como(dono);
    await db.query("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha, almoco_inicio, almoco_fim) values ($1, 2, '09:00', '18:00', '12:00', '13:15')", [salao]);
    await deveFalhar("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha, almoco_inicio, almoco_fim) values ($1, 3, '09:00', '18:00', '08:00', '09:30')", [salao]);
    await deveFalhar("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha, almoco_inicio) values ($1, 4, '09:00', '18:00', '12:00')", [salao]);
  });
});
