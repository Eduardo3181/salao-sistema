/**
 * Lembretes de retorno (pedido da dona, 08/12/2026): o profissional escolhe a data e o sistema avisa no dia.
 * Quem criou, o dono e a recepção veem; assistentes não. Vários por cliente. Isolamento entre salões e LGPD.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", anaUser = "", biaUser = "", daniUser = "", salaoA = "";
let cliente = "", recusou = "", hoje = "", lembreteAna = "", lembreteFuturo = "", lembreteRecusou = "";

const lista = async () => (await db.query("select * from public.lembretes_para_avisar($1)", [salaoA])).rows;
const somarDias = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  anaUser = await criarUsuario();
  biaUser = await criarUsuario();
  daniUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await colocarNaEquipe(salaoA, biaUser, "profissional");
  await comoAdmin();
  await db.query("insert into public.usuarios_salao (salao_id, user_id, perfil) values ($1, $2, 'assistente')", [salaoA, daniUser]);
  await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2)", [salaoA, anaUser]);
  await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Bia', 'profissional', $2)", [salaoA, biaUser]);
  cliente = (await db.query("insert into public.clientes (salao_id, nome, telefone) values ($1, 'Cliente Fictícia', '11987654321') returning id", [salaoA])).rows[0].id;
  recusou = (await db.query("insert into public.clientes (salao_id, nome, telefone) values ($1, 'Outra Fictícia', '11912345678') returning id", [salaoA])).rows[0].id;
  await db.query("insert into public.consentimentos_whatsapp (salao_id, cliente_id, aceitou) values ($1, $2, false)", [salaoA, recusou]);
  hoje = (await db.query("select privado.hoje_brasilia()::text as d")).rows[0].d;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Criar lembrete", () => {
  it("profissional, recepção e dono criam; vários por cliente", async () => {
    await como(anaUser);
    lembreteAna = (await db.query("select public.criar_lembrete_cliente($1, $2::date, 'Retoque de raiz') as id", [cliente, hoje])).rows[0].id;
    lembreteFuturo = (await db.query("select public.criar_lembrete_cliente($1, $2::date) as id", [cliente, somarDias(hoje, 28)])).rows[0].id;
    lembreteRecusou = (await db.query("select public.criar_lembrete_cliente($1, $2::date) as id", [recusou, hoje])).rows[0].id;
    await como(recepcaoA);
    await db.query("select public.criar_lembrete_cliente($1, $2::date)", [cliente, hoje]);
    await como(donoA);
    await db.query("select public.criar_lembrete_cliente($1, $2::date, 'Hidratação')", [cliente, somarDias(hoje, 60)]);
    await comoAdmin();
    expect((await db.query("select count(*)::int as n from public.clientes_lembretes where cliente_id = $1", [cliente])).rows[0].n).toBe(4);
  });

  it("não aceita data no passado nem a mais de 2 anos", async () => {
    await como(anaUser);
    await deveFalhar("select public.criar_lembrete_cliente($1, $2::date)", [cliente, somarDias(hoje, -1)]);
    await deveFalhar("select public.criar_lembrete_cliente($1, $2::date)", [cliente, somarDias(hoje, 800)]);
  });

  it("assistente e outro salão não criam", async () => {
    await como(daniUser);
    await deveFalhar("select public.criar_lembrete_cliente($1, $2::date)", [cliente, hoje]);
    await como(donoB);
    await deveFalhar("select public.criar_lembrete_cliente($1, $2::date)", [cliente, hoje]);
  });

  it("o histórico não guarda a nota", async () => {
    await comoAdmin();
    const log = (await db.query("select antes, depois from public.audit_log where entidade = 'clientes_lembretes' and entidade_id = $1", [lembreteAna])).rows;
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain("Retoque");
  });
});

describe("Quem vê e o aviso do dia", () => {
  it("o profissional vê só os dele, com telefone; sem os de outros nem os futuros", async () => {
    await como(anaUser);
    const l = await lista();
    expect(l.map((x) => x.id).sort()).toEqual([lembreteAna, lembreteRecusou].sort());
    const doAna = l.find((x) => x.id === lembreteAna);
    expect(doAna).toMatchObject({ cliente: "Cliente Fictícia", telefone: "11987654321", recusou_mensagens: false, nota: "Retoque de raiz", profissional: "Ana" });
    expect(l.find((x) => x.id === lembreteRecusou)?.recusou_mensagens).toBe(true);
    expect((await db.query("select id from public.clientes_lembretes")).rows).toHaveLength(3);
    await como(biaUser);
    expect(await lista()).toEqual([]);
    expect((await db.query("select id from public.clientes_lembretes")).rows).toEqual([]);
  });

  it("dono e recepção veem todos os do dia", async () => {
    for (const quem of [donoA, recepcaoA]) {
      await como(quem);
      expect(await lista()).toHaveLength(3);
      expect((await db.query("select id from public.clientes_lembretes")).rows).toHaveLength(5);
    }
  });

  it("assistente e outro salão não veem nada", async () => {
    await como(daniUser);
    await deveFalhar("select * from public.lembretes_para_avisar($1)", [salaoA]);
    expect((await db.query("select id from public.clientes_lembretes")).rows).toEqual([]);
    await como(donoB);
    await deveFalhar("select * from public.lembretes_para_avisar($1)", [salaoA]);
    expect((await db.query("select id from public.clientes_lembretes")).rows).toEqual([]);
    await deveFalhar("select public.marcar_lembrete_avisado($1)", [lembreteAna]);
    await deveFalhar("select public.apagar_lembrete_cliente($1)", [lembreteAna]);
  });
});

describe("Já avisei e apagar", () => {
  it("outro profissional não marca; a recepção marca e o lembrete sai da lista", async () => {
    await como(biaUser);
    await deveFalhar("select public.marcar_lembrete_avisado($1)", [lembreteAna]);
    await como(recepcaoA);
    await db.query("select public.marcar_lembrete_avisado($1)", [lembreteAna]);
    await deveFalhar("select public.marcar_lembrete_avisado($1)", [lembreteAna]);
    await como(anaUser);
    expect((await lista()).map((x) => x.id)).toEqual([lembreteRecusou]);
  });

  it("recepção não apaga o lembrete da profissional; a profissional e o dono apagam", async () => {
    await como(recepcaoA);
    await deveFalhar("select public.apagar_lembrete_cliente($1)", [lembreteFuturo]);
    await como(biaUser);
    await deveFalhar("select public.apagar_lembrete_cliente($1)", [lembreteFuturo]);
    await como(anaUser);
    await db.query("select public.apagar_lembrete_cliente($1)", [lembreteFuturo]);
    await como(donoA);
    await db.query("select public.apagar_lembrete_cliente($1)", [lembreteRecusou]);
    await comoAdmin();
    expect((await db.query("select id from public.clientes_lembretes where id = any($1)", [[lembreteFuturo, lembreteRecusou]])).rows).toEqual([]);
  });
});

describe("LGPD", () => {
  it("os dados entregues à cliente trazem os lembretes; apagar os dados apaga os lembretes", async () => {
    await como(donoA);
    const d = (await db.query("select public.exportar_dados_cliente($1, $2) as d", [salaoA, cliente])).rows[0].d;
    expect(d.lembretes.map((l: { nota: string | null }) => l.nota).sort()).toEqual(["Hidratação", "Retoque de raiz", null]);
    await db.query("select public.remover_dados_cliente($1, $2)", [salaoA, cliente]);
    await comoAdmin();
    expect((await db.query("select id from public.clientes_lembretes where cliente_id = $1", [cliente])).rows).toEqual([]);
    await como(anaUser);
    await deveFalhar("select public.criar_lembrete_cliente($1, $2::date)", [cliente, hoje]);
  });
});
