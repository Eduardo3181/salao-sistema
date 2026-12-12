/**
 * Preço (e duração) próprio da profissional vale também na agenda da equipe e na comanda
 * (decisão da dona, 12/12/2026: "Sim, nos dois").
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let dono = "", recep = "", anaUser = "", salao = "";
let ana = "", bia = "", corte = "", escova = "", cliente = "";

const emDias = (dias: number, hora: string) => {
  const d = new Date(Date.now() + dias * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return `${d}T${hora}:00-03:00`;
};
const criar = async (servico: string, prof: string, inicio: string) =>
  (await db.query("select public.criar_agendamento($1, $2, $3::jsonb) as id", [salao, cliente, JSON.stringify([{ servico_id: servico, profissional_id: prof, inicio }])])).rows[0]
    .id as string;
const itemDoHorario = async (ag: string) =>
  (
    await db.query(
      "select id, preco_centavos::int as preco, extract(epoch from fim - inicio)::int / 60 as dur from public.agendamento_itens where agendamento_id = $1",
      [ag],
    )
  ).rows[0];

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  dono = await criarUsuario();
  recep = await criarUsuario();
  anaUser = await criarUsuario();
  salao = await criarSalao(dono, "Salão Preço Próprio");
  await colocarNaEquipe(salao, recep, "recepcao");
  await colocarNaEquipe(salao, anaUser, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome, user_id) values ($1, 'Ana Teste', $2) returning id", [salao, anaUser])).rows[0].id;
  bia = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Bia Teste') returning id", [salao])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salao])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 30, 8000) returning id", [salao, cat])).rows[0].id;
  escova = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Escova', 60, 6000) returning id", [salao, cat])).rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salao])).rows[0].id;
  // Ana: corte a R$ 95, em 45 min; escova a R$ 70. Bia: preço normal.
  await como(dono);
  await db.query("select public.salvar_servicos_profissional($1, $2::jsonb)", [
    ana,
    JSON.stringify([
      { servico_id: corte, duracao_min: 45, preco_centavos: 9500 },
      { servico_id: escova, preco_centavos: 7000 },
    ]),
  ]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Preço próprio na agenda da equipe", () => {
  it("marcar com a Ana usa o preço e a duração dela; com a Bia, o do serviço", async () => {
    await como(recep);
    expect(await itemDoHorario(await criar(corte, ana, emDias(2, "10:00")))).toMatchObject({ preco: 9500, dur: 45 });
    expect(await itemDoHorario(await criar(corte, bia, emDias(2, "10:00")))).toMatchObject({ preco: 8000, dur: 30 });
  });

  it("remarcar para outra profissional: o preço acompanha", async () => {
    await como(recep);
    const ag = await criar(corte, ana, emDias(3, "10:00"));
    const item = await itemDoHorario(ag);
    await db.query("select public.remarcar_item($1, $2, $3)", [item.id, emDias(3, "11:00"), bia]);
    expect((await itemDoHorario(ag)).preco).toBe(8000);
    await db.query("select public.remarcar_item($1, $2, $3)", [item.id, emDias(3, "11:00"), ana]);
    expect((await itemDoHorario(ag)).preco).toBe(9500);
  });
});

describe("Preço próprio na comanda", () => {
  let comanda = "";

  it("comanda aberta pelo horário traz o preço da Ana", async () => {
    await como(recep);
    const ag = await criar(corte, ana, emDias(0, "20:00"));
    comanda = (await db.query("select public.abrir_comanda($1, $2, $3) as id", [salao, cliente, ag])).rows[0].id;
    const itens = (await db.query("select preco_tabela_centavos::int t, preco_unitario_centavos::int u from public.comanda_itens where comanda_id = $1", [comanda])).rows;
    expect(itens).toEqual([{ t: 9500, u: 9500 }]);
  });

  it("a própria Ana lança a escova sem poder mudar preço: entra a R$ 70 (o dela)", async () => {
    await como(anaUser);
    await db.query("select public.lancar_item_comanda($1, 'servico', $2)", [comanda, escova]);
    await comoAdmin();
    const r = (await db.query("select preco_tabela_centavos::int t, preco_unitario_centavos::int u from public.comanda_itens where comanda_id = $1 and servico_id = $2", [comanda, escova])).rows;
    expect(r).toEqual([{ t: 7000, u: 7000 }]);
  });

  it("recepção lança para a Bia: preço do serviço", async () => {
    await como(recep);
    await db.query("select public.lancar_item_comanda($1, 'servico', $2, $3)", [comanda, escova, bia]);
    await comoAdmin();
    const r = (await db.query("select preco_unitario_centavos::int u from public.comanda_itens where comanda_id = $1 and profissional_id = $2", [comanda, bia])).rows;
    expect(r).toEqual([{ u: 6000 }]);
  });

  it("trocar o serviço do item da Ana: preço dela para o serviço novo", async () => {
    await comoAdmin();
    const item = (await db.query("select id from public.comanda_itens where comanda_id = $1 and servico_id = $2", [comanda, corte])).rows[0].id;
    await como(recep);
    await db.query("select public.trocar_servico_item($1, $2)", [item, escova]);
    await comoAdmin();
    const r = (await db.query("select preco_unitario_centavos::int u from public.comanda_itens where id = $1", [item])).rows[0];
    expect(r.u).toBe(7000);
  });

  it("mudar o preço da Ana depois não altera o que já foi lançado", async () => {
    await como(dono);
    await db.query("select public.salvar_servicos_profissional($1, $2::jsonb)", [ana, JSON.stringify([{ servico_id: corte }, { servico_id: escova, preco_centavos: 9900 }])]);
    await comoAdmin();
    const valores = (await db.query("select preco_unitario_centavos::int u from public.comanda_itens where comanda_id = $1 and profissional_id = $2 order by 1", [comanda, ana])).rows;
    expect(valores).toEqual([{ u: 7000 }, { u: 7000 }]);
  });
});
