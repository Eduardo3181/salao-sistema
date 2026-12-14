/**
 * Agendamento online, item 6: a cliente confirma o pedido com nome e celular (decisão da dona, 12/12/2026).
 * Cada salão escolhe se o pedido entra direto ou aguardando confirmação. Limites contra abuso.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, comoServidor, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe, marcarTodosOsServicos } = novaConexao();

let donoA = "", recepA = "", salaoA = "", salaoB = "";
let ana = "", bia = "", beto = "", corte = "", escova = "", corteB = "";
const SLUG = "salao-pedido-teste";
const SLUG_B = "salao-b-pedido-teste";
const DIA = new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const as = (hhmm: string, dia = DIA) => `${dia}T${hhmm}:00-03:00`;

const pedir = (o: { servicos?: string[]; prof?: string; inicio?: string; nome?: string; tel?: string; aparelho?: string; slug?: string } = {}) =>
  db.query("select public.link_agendar($1, $2::uuid[], $3, $4, $5, $6, $7) as r", [
    o.slug ?? SLUG,
    o.servicos ?? [corte],
    o.prof ?? ana,
    o.inicio ?? as("10:00"),
    o.nome ?? "Cliente Fictícia",
    o.tel ?? "11988887777",
    o.aparelho ?? "aparelho-1",
  ]);
const pedirFalha = async (o: Parameters<typeof pedir>[0] = {}) => {
  const e = await deveFalhar("select public.link_agendar($1, $2::uuid[], $3, $4, $5, $6, $7) as r", [
    o.slug ?? SLUG,
    o.servicos ?? [corte],
    o.prof ?? ana,
    o.inicio ?? as("10:00"),
    o.nome ?? "Cliente Fictícia",
    o.tel ?? "11988887777",
    o.aparelho ?? "aparelho-1",
  ]);
  return e.message;
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  recepA = await criarUsuario();
  const donoB = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão Pedido");
  salaoB = await criarSalao(donoB, "Salão B Pedido");
  await colocarNaEquipe(salaoA, recepA, "recepcao");
  await comoAdmin();
  const prof = async (salao: string, nome: string) =>
    (await db.query("insert into public.profissionais (salao_id, nome) values ($1, $2) returning id", [salao, nome])).rows[0].id as string;
  ana = await prof(salaoA, "Ana Teste");
  bia = await prof(salaoA, "Bia Teste");
  beto = await prof(salaoB, "Beto do B");
  const cat = async (s: string) => (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [s])).rows[0].id;
  const catA = await cat(salaoA);
  const serv = async (s: string, c: string, nome: string, dur: number, prep = 0) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos, duracao_preparo_min) values ($1, $2, $3, $4, 8000, $5) returning id", [s, c, nome, dur, prep]))
      .rows[0].id as string;
  corte = await serv(salaoA, catA, "Corte", 30, 10);
  escova = await serv(salaoA, catA, "Escova", 60);
  corteB = await serv(salaoB, await cat(salaoB), "Corte do B", 30);
  // Todas as profissionais fazem todos os serviços. Ana tem preço próprio no corte.
  await marcarTodosOsServicos(salaoA, salaoB);
  await db.query("update public.profissional_servicos set preco_centavos = 9500 where profissional_id = $1 and servico_id = $2", [ana, corte]);
  for (const s of [salaoA, salaoB])
    for (let d = 0; d < 7; d++) await db.query("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha) values ($1, $2, '09:00', '18:00')", [s, d]);
  await db.query("insert into public.configuracao_online (salao_id, slug, ativo, antecedencia_min_h) values ($1, $2, true, 0), ($3, $4, true, 0)", [salaoA, SLUG, salaoB, SLUG_B]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Pedido pelo link", () => {
  let ag = "";

  it("grava cliente nova, agendamento online e os serviços em sequência (preço próprio, preparo ocupa)", async () => {
    await comoServidor();
    const r = (await pedir({ servicos: [corte, escova] })).rows[0].r;
    expect(r.pendente).toBe(false);
    ag = r.agendamento_id;
    await comoAdmin();
    const a = (await db.query("select origem, situacao, pedido_pendente, aceite_privacidade_em is not null as aceite, cliente_id from public.agendamentos where id = $1", [ag])).rows[0];
    expect(a).toMatchObject({ origem: "online", situacao: "agendado", pedido_pendente: false, aceite: true });
    const cl = (await db.query("select nome, telefone, salao_id from public.clientes where id = $1", [a.cliente_id])).rows[0];
    expect(cl).toEqual({ nome: "Cliente Fictícia", telefone: "11988887777", salao_id: salaoA });
    const itens = (
      await db.query(
        `select servico_id, profissional_id, preco_centavos::int as preco,
                to_char(inicio at time zone 'America/Sao_Paulo', 'HH24:MI') as de, to_char(fim at time zone 'America/Sao_Paulo', 'HH24:MI') as ate
         from public.agendamento_itens where agendamento_id = $1 order by inicio`,
        [ag],
      )
    ).rows;
    expect(itens).toEqual([
      { servico_id: corte, profissional_id: ana, preco: 9500, de: "10:00", ate: "10:40" },
      { servico_id: escova, profissional_id: ana, preco: 8000, de: "10:40", ate: "11:40" },
    ]);
  });

  it("o mesmo celular de novo usa a mesma ficha (não duplica a cliente)", async () => {
    await comoServidor();
    await pedir({ prof: bia, inicio: as("14:00"), nome: "Outro Nome" });
    await comoAdmin();
    const fichas = (await db.query("select nome from public.clientes where salao_id = $1 and telefone = '11988887777'", [salaoA])).rows;
    expect(fichas).toEqual([{ nome: "Cliente Fictícia" }]);
  });

  it("horário que acabou de ser ocupado ou fora da grade: recusado com mensagem clara", async () => {
    await comoServidor();
    expect(await pedirFalha({ inicio: as("10:30"), tel: "11911112222" })).toMatch(/não está mais disponível/);
    expect(await pedirFalha({ inicio: as("10:05"), tel: "11911112222" })).toMatch(/não está mais disponível/);
    expect(await pedirFalha({ inicio: as("17:45"), tel: "11911112222" })).toMatch(/não está mais disponível/);
  });

  it("dados inválidos: mensagem clara", async () => {
    await comoServidor();
    expect(await pedirFalha({ nome: " a " })).toMatch(/nome/);
    expect(await pedirFalha({ tel: "1199" })).toMatch(/celular/);
    expect(await pedirFalha({ servicos: [corte, corte] })).toMatch(/incompleto/);
    expect(await pedirFalha({ aparelho: "" })).toMatch(/incompleto/);
  });

  it("só o servidor do sistema grava: visitante e equipe não chamam direto", async () => {
    await como(null);
    await deveFalhar("select public.link_agendar($1, $2::uuid[], $3, $4, 'X Teste', '11977776666', 'a')", [SLUG, [corte], ana, as("15:00")]);
    await como(donoA);
    await deveFalhar("select public.link_agendar($1, $2::uuid[], $3, $4, 'X Teste', '11977776666', 'a')", [SLUG, [corte], ana, as("15:00")]);
  });

  it("isolamento: serviço ou profissional de outro salão não entra pelo endereço deste", async () => {
    await comoServidor();
    expect(await pedirFalha({ servicos: [corteB], tel: "11933334444" })).toMatch(/não está mais disponível/);
    expect(await pedirFalha({ prof: beto, tel: "11933334444" })).toMatch(/não está mais disponível/);
    // A cliente fica só no salão do endereço.
    await pedir({ slug: SLUG_B, servicos: [corteB], prof: beto, tel: "11988887777", inicio: as("09:00") });
    await comoAdmin();
    const porSalao = (await db.query("select salao_id, count(*)::int n from public.clientes where telefone = '11988887777' group by salao_id order by n", [])).rows;
    expect(porSalao.length).toBe(2);
    // Ninguém da equipe lê o registro de pedidos.
    await como(donoA);
    await deveFalhar("select * from public.pedidos_online");
  });

  it("link desligado: não grava", async () => {
    await comoAdmin();
    await db.query("update public.configuracao_online set ativo = false where salao_id = $1", [salaoA]);
    await comoServidor();
    expect(await pedirFalha({ inicio: as("16:00"), tel: "11955556666" })).toMatch(/fechado/);
    await comoAdmin();
    await db.query("update public.configuracao_online set ativo = true where salao_id = $1", [salaoA]);
  });
});

describe("Aguardando confirmação (escolha do salão)", () => {
  let ag = "";

  it("com 'aguardando', o pedido entra pendente e o horário fica reservado", async () => {
    await comoAdmin();
    await db.query("update public.configuracao_online set pedido_entra = 'aguardando' where salao_id = $1", [salaoA]);
    await comoServidor();
    const r = (await pedir({ prof: bia, inicio: as("09:00"), tel: "11966667777" })).rows[0].r;
    expect(r.pendente).toBe(true);
    ag = r.agendamento_id;
    expect(await pedirFalha({ prof: bia, inicio: as("09:00"), tel: "11966660000" })).toMatch(/não está mais disponível/);
  });

  it("a recepção aceita o pedido; outro salão não consegue", async () => {
    const donoB = (await db.query("select user_id from public.usuarios_salao where salao_id = $1", [salaoB])).rows[0].user_id;
    await como(donoB);
    await deveFalhar("select public.aceitar_pedido_online($1)", [ag]);
    await como(recepA);
    await db.query("select public.aceitar_pedido_online($1)", [ag]);
    await comoAdmin();
    expect((await db.query("select pedido_pendente from public.agendamentos where id = $1", [ag])).rows[0].pedido_pendente).toBe(false);
  });

  it("mudar a situação (ex.: cancelar) também tira o 'aguardando'", async () => {
    await comoServidor();
    const r = (await pedir({ prof: bia, inicio: as("16:00"), tel: "11966668888" })).rows[0].r;
    await comoAdmin();
    await db.query("update public.agendamentos set situacao = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'salao_desmarcou' where id = $1", [r.agendamento_id]);
    expect((await db.query("select pedido_pendente from public.agendamentos where id = $1", [r.agendamento_id])).rows[0].pedido_pendente).toBe(false);
    await db.query("update public.configuracao_online set pedido_entra = 'agendado' where salao_id = $1", [salaoA]);
  });

  it("o dono escolhe pela tela de configuração (salvar_configuracao_online)", async () => {
    await como(donoA);
    await db.query("select public.salvar_configuracao_online($1, $2::jsonb)", [salaoA, JSON.stringify({ slug: SLUG, pedido_entra: "aguardando" })]);
    await comoAdmin();
    expect((await db.query("select pedido_entra from public.configuracao_online where salao_id = $1", [salaoA])).rows[0].pedido_entra).toBe("aguardando");
    await como(donoA);
    expect((await deveFalhar("select public.salvar_configuracao_online($1, $2::jsonb)", [salaoA, JSON.stringify({ slug: SLUG, pedido_entra: "talvez" })])).message).toMatch(/permitido/);
    await db.query("select public.salvar_configuracao_online($1, $2::jsonb)", [salaoA, JSON.stringify({ slug: SLUG, pedido_entra: "agendado" })]);
  });
});

describe("Limites contra abuso", () => {
  it("no máximo 3 horários futuros pelo link por celular", async () => {
    await comoServidor();
    const tel = "11970000001";
    for (const h of ["11:00", "12:00", "13:00"]) await pedir({ prof: bia, inicio: as(h), tel, aparelho: "aparelho-limite-1" });
    expect(await pedirFalha({ prof: bia, inicio: as("15:00"), tel, aparelho: "aparelho-limite-1" })).toMatch(/já tem 3 horários/);
  });

  it("no máximo 10 pedidos por aparelho por hora", async () => {
    await comoServidor();
    const dia2 = new Date(Date.now() + 8 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const horas = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30", "13:00", "13:30"];
    for (let i = 0; i < 10; i++) await pedir({ prof: i % 2 ? ana : bia, inicio: as(horas[i], dia2), tel: `1198000000${i}`, aparelho: "aparelho-robo" });
    expect(await pedirFalha({ prof: ana, inicio: as("15:00", dia2), tel: "11981111111", aparelho: "aparelho-robo" })).toMatch(/Muitos pedidos/);
  });
});
