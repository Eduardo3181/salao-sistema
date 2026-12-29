/**
 * Retirar só um serviço do horário (pedido da dona, 29/12/2026): marcou corte e reflexo e desistiu do reflexo.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepcaoA = "", assistenteA = "", anaUser = "", salaoA = "";
let ana = "", bia = "", corte = "", reflexo = "", cliente = "";
let ag = "", itCorte = "", itReflexo = "";

const retirar = "select public.retirar_servico_do_horario($1)";
const amanha = (hora: string) =>
  `${new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })}T${hora}:00-03:00`;
const servicos = async () => {
  await comoAdmin();
  return (await db.query("select servico_id from public.agendamento_itens where agendamento_id = $1", [ag])).rows.map((r) => r.servico_id);
};
const marcar = async (profReflexo: string) => {
  await como(recepcaoA);
  ag = (await db.query("select public.criar_agendamento($1, $2, $3::jsonb) as id", [
    salaoA, cliente, JSON.stringify([
      { servico_id: corte, profissional_id: ana, inicio: amanha("10:00") },
      { servico_id: reflexo, profissional_id: profReflexo, inicio: amanha("11:00") },
    ]),
  ])).rows[0].id;
  await comoAdmin();
  const r = (await db.query("select id, servico_id from public.agendamento_itens where agendamento_id = $1", [ag])).rows;
  itCorte = r.find((x) => x.servico_id === corte).id;
  itReflexo = r.find((x) => x.servico_id === reflexo).id;
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepcaoA = await criarUsuario();
  assistenteA = await criarUsuario();
  anaUser = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepcaoA, "recepcao");
  await colocarNaEquipe(salaoA, assistenteA, "assistente");
  await colocarNaEquipe(salaoA, anaUser, "profissional");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome, tipo, user_id) values ($1, 'Ana', 'profissional', $2) returning id", [salaoA, anaUser])).rows[0].id;
  bia = (await db.query("insert into public.profissionais (salao_id, nome, tipo) values ($1, 'Bia', 'profissional') returning id", [salaoA])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  const serv = async (nome: string) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, 40, 9000) returning id", [salaoA, cat, nome])).rows[0].id;
  corte = await serv("Corte");
  reflexo = await serv("Reflexo");
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salaoA])).rows[0].id;
});

beforeEach(async () => {
  await comoAdmin();
  await marcar(ana);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Retirar só um serviço do horário", () => {
  it("sai só o reflexo; o corte continua marcado e a retirada fica registrada", async () => {
    await como(recepcaoA);
    await db.query(retirar, [itReflexo]);
    expect(await servicos()).toEqual([corte]);
    expect((await db.query("select situacao from public.agendamentos where id = $1", [ag])).rows[0].situacao).toBe("agendado");
    expect((await db.query("select user_id from public.audit_log where entidade = 'agendamento_itens' and acao = 'delete' and entidade_id = $1", [itReflexo])).rows)
      .toEqual([{ user_id: recepcaoA }]);
  });

  it("o último serviço não sai por aqui", async () => {
    await como(donoA);
    await db.query(retirar, [itReflexo]);
    await deveFalhar(retirar, [itCorte]);
    expect(await servicos()).toEqual([corte]);
  });

  it("outro salão, assistente e visitante não retiram", async () => {
    await como(donoB);
    await deveFalhar(retirar, [itReflexo]);
    await como(assistenteA);
    await deveFalhar(retirar, [itReflexo]);
    expect(await servicos()).toHaveLength(2);
    expect((await db.query("select has_function_privilege('anon', 'public.retirar_servico_do_horario(uuid)', 'execute') as p")).rows[0].p).toBe(false);
  });

  it("profissional retira se todos os serviços forem dela; com outra pessoa no horário, não", async () => {
    await como(anaUser);
    await db.query(retirar, [itReflexo]);
    expect(await servicos()).toEqual([corte]);
    await marcar(bia);
    await como(anaUser);
    await deveFalhar(retirar, [itCorte]);
    expect(await servicos()).toHaveLength(2);
  });

  it("horário encerrado não muda", async () => {
    await como(recepcaoA);
    await db.query("select public.mudar_situacao_agendamento($1, 'cancelado', 'cliente_desmarcou')", [ag]);
    await deveFalhar(retirar, [itReflexo]);
    // Cancelou tudo sem querer: traz de volta e retira só um.
    await db.query("select public.mudar_situacao_agendamento($1, 'agendado')", [ag]);
    await db.query(retirar, [itReflexo]);
    expect(await servicos()).toEqual([corte]);
  });

  it("se já está na comanda, retira primeiro de lá; o item da comanda continua guardado", async () => {
    await como(recepcaoA);
    await db.query("select public.abrir_comanda($1, $2, $3)", [salaoA, cliente, ag]);
    await deveFalhar(retirar, [itReflexo]);
    await comoAdmin();
    const ci = (await db.query("update public.comanda_itens set removido_em = now(), motivo_remocao = 'teste' where agendamento_item_id = $1 returning id", [itReflexo])).rows[0].id;
    await como(recepcaoA);
    await db.query(retirar, [itReflexo]);
    expect(await servicos()).toEqual([corte]);
    expect((await db.query("select agendamento_item_id from public.comanda_itens where id = $1", [ci])).rows).toEqual([{ agendamento_item_id: null }]);
  });
});
