/**
 * Agendamento online, item 1 (docs/agendamento-online.md, seção 13): modelo de dados e trava.
 * Testes da seção 11 que valem neste item:
 *   1. Dois pedidos simultâneos para o mesmo horário: só um é gravado.
 *   8. Um salão não enxerga dados de outro (isolamento no banco).
 * Mais: encaixe da equipe continua permitido (decisão da dona, 11/12/2026), espera libera a profissional,
 * bloqueio impede o online, origem não muda.
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepA = "", salaoA = "", salaoB = "";
let ana = "", bia = "", cliente = "", corte = "", coloracao = "";
const DIA = "2027-03-10"; // uma quarta-feira no futuro

const hora = (hhmm: string) => `${DIA}T${hhmm}:00-03:00`;

/**
 * Grava um agendamento com um item (como administrador, direto nas tabelas).
 * comPausa: usa a coloração (pausa de 30 a 90 min depois do início, preenchida sozinha pelo cadastro do serviço).
 */
async function marcar(origem: "online" | "interno", prof: string, de: string, ate: string, comPausa = false, conexao = db) {
  const ag = (
    await conexao.query("insert into public.agendamentos (salao_id, cliente_id, origem) values ($1, $2, $3) returning id", [salaoA, cliente, origem])
  ).rows[0].id as string;
  await conexao.query(
    `insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
     values ($1, $2, $3, $4, $5, $6, 5000)`,
    [salaoA, ag, comPausa ? coloracao : corte, prof, hora(de), hora(ate)],
  );
  return ag;
}

/** Tenta marcar dentro de um savepoint; devolve a mensagem de erro, ou null se gravou. */
async function tentar(...args: Parameters<typeof marcar>) {
  await db.query("savepoint t");
  try {
    await marcar(...args);
    await db.query("release savepoint t");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint t");
    return (e as Error).message;
  }
}

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepA = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepA, "recepcao");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Ana Teste') returning id", [salaoA])).rows[0].id;
  bia = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Bia Teste') returning id", [salaoA])).rows[0].id;
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salaoA])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (
    await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 30, 5000) returning id", [salaoA, cat])
  ).rows[0].id;
  coloracao = (
    await db.query(
      "insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos, espera_apos_min, duracao_espera_min) values ($1, $2, 'Coloração', 120, 9000, 30, 60) returning id",
      [salaoA, cat],
    )
  ).rows[0].id;
  // O sistema marca todos os serviços para todas as profissionais; aqui fica só Ana com corte.
  await db.query("delete from public.profissional_servicos where salao_id = $1", [salaoA]);
  await db.query("insert into public.profissional_servicos (salao_id, profissional_id, servico_id, preco_centavos) values ($1, $2, $3, 6000)", [salaoA, ana, corte]);
  await db.query("insert into public.configuracao_online (salao_id, slug) values ($1, 'salao-a-teste-online')", [salaoA]);
  await db.query("insert into public.configuracao_online_slugs_antigos (slug, salao_id, valido_ate) values ('salao-a-antigo-teste', $1, now() + interval '30 days')", [salaoA]);
  await db.query(
    "insert into public.codigos_verificacao (salao_id, telefone_hash, codigo_hash, finalidade, expira_em) values ($1, 'x', 'y', 'agendar', now() + interval '10 minutes')",
    [salaoA],
  );
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Trava do agendamento online (mesma conexão)", () => {
  it("online em cima de horário ocupado: recusado", async () => {
    await comoAdmin();
    await marcar("interno", ana, "10:00", "11:00");
    expect(await tentar("online", ana, "10:30", "11:00")).toMatch(/acabou de ser ocupado/);
    expect(await tentar("online", ana, "09:30", "10:30")).toMatch(/acabou de ser ocupado/);
    expect(await tentar("online", ana, "11:00", "11:30")).toBeNull(); // encostado no fim: pode
    expect(await tentar("online", bia, "10:00", "11:00")).toBeNull(); // outra profissional: pode
  });

  it("encaixe da equipe continua permitido, inclusive em cima de um online", async () => {
    await comoAdmin();
    await marcar("online", ana, "14:00", "15:00");
    expect(await tentar("interno", ana, "14:00", "14:30")).toBeNull();
  });

  it("espera libera a profissional; preparo e o resto do serviço não", async () => {
    await comoAdmin();
    // Coloração 16:00–18:00 com espera 16:30–17:30
    await marcar("interno", bia, "16:00", "18:00", true);
    expect(await tentar("online", bia, "16:30", "17:30")).toBeNull();
    expect(await tentar("online", bia, "17:30", "18:00")).toMatch(/acabou de ser ocupado/);
  });

  it("bloqueio (da profissional ou do salão) impede o online; agendamento cancelado não", async () => {
    await comoAdmin();
    await db.query("insert into public.bloqueios (salao_id, profissional_id, inicio, fim) values ($1, $2, $3, $4)", [salaoA, ana, hora("08:00"), hora("09:00")]);
    await db.query("insert into public.bloqueios (salao_id, inicio, fim) values ($1, $2, $3)", [salaoA, hora("19:00"), hora("20:00")]);
    expect(await tentar("online", ana, "08:30", "09:00")).toMatch(/não está disponível/);
    expect(await tentar("online", bia, "19:00", "19:30")).toMatch(/não está disponível/);

    const cancelado = await marcar("interno", ana, "12:00", "13:00");
    await db.query("update public.agendamentos set situacao = 'cancelado', cancelado_em = now() where id = $1", [cancelado]);
    expect(await tentar("online", ana, "12:00", "12:30")).toBeNull();
  });

  it("online cancelado não volta a valer se o horário já foi ocupado; origem não muda", async () => {
    await comoAdmin();
    const ag = await marcar("online", bia, "20:30", "21:00");
    await db.query("update public.agendamentos set situacao = 'cancelado', cancelado_em = now() where id = $1", [ag]);
    await marcar("online", bia, "20:30", "21:00");
    await deveFalhar("update public.agendamentos set situacao = 'agendado', cancelado_em = null where id = $1", [ag]);
    await deveFalhar("update public.agendamentos set origem = 'interno' where id = $1", [ag]);
  });

  it("remarcar um online para cima de outro horário ocupado: recusado", async () => {
    await comoAdmin();
    await marcar("interno", ana, "15:30", "16:00");
    const ag = await marcar("online", ana, "16:30", "17:00");
    await deveFalhar("update public.agendamento_itens set inicio = $2, fim = $3 where agendamento_id = $1", [ag, hora("15:30"), hora("16:00")]);
  });
});

describe("Teste 8: isolamento entre salões nas tabelas novas", () => {
  it("dono e recepção do salão A veem o que é do A", async () => {
    for (const quem of [donoA, recepA]) {
      await como(quem);
      expect((await db.query("select count(*)::int n from public.profissional_servicos")).rows[0].n).toBe(1);
      expect((await db.query("select slug from public.configuracao_online")).rows).toEqual([{ slug: "salao-a-teste-online" }]);
    }
    await como(donoA);
    expect((await db.query("select count(*)::int n from public.configuracao_online_slugs_antigos")).rows[0].n).toBe(1);
    await como(recepA);
    expect((await db.query("select count(*)::int n from public.configuracao_online_slugs_antigos")).rows[0].n).toBe(0);
  });

  it("dono de outro salão e visitante não veem nada do salão A", async () => {
    const tabelas = ["profissional_servicos", "configuracao_online", "configuracao_online_slugs_antigos"];
    await como(donoB);
    for (const t of tabelas) expect((await db.query(`select count(*)::int n from public.${t}`)).rows[0].n).toBe(0);
    await como(null); // visitante nem tem permissão de ler
    for (const t of tabelas) await deveFalhar(`select count(*) from public.${t}`);
  });

  it("ninguém lê nem grava direto os códigos de verificação, e ninguém grava direto nas tabelas novas", async () => {
    for (const quem of [donoA, recepA, donoB, null]) {
      await como(quem);
      await deveFalhar("select * from public.codigos_verificacao");
      await deveFalhar("insert into public.configuracao_online (salao_id, slug) values ($1, 'invasao-teste')", [salaoB]);
      await deveFalhar("insert into public.profissional_servicos (salao_id, profissional_id, servico_id) values ($1, $2, $3)", [salaoA, bia, corte]);
    }
  });

  it("'mostrar no link' só o dono do salão muda", async () => {
    for (const quem of [recepA, donoB]) {
      await como(quem);
      expect((await db.query("update public.profissionais set mostrar_no_link = false where id = $1", [ana])).rowCount).toBe(0);
    }
    await como(null);
    await deveFalhar("update public.profissionais set mostrar_no_link = false where id = $1", [ana]);
    await como(donoA);
    expect((await db.query("update public.profissionais set mostrar_no_link = false where id = $1", [ana])).rowCount).toBe(1);
    await comoAdmin();
    await db.query("update public.profissionais set mostrar_no_link = true where id = $1", [ana]);
  });

  it("o endereço do link é único no sistema", async () => {
    await comoAdmin();
    await deveFalhar("insert into public.configuracao_online (salao_id, slug) values ($1, 'salao-a-teste-online')", [salaoB]);
    await deveFalhar("insert into public.configuracao_online (salao_id, slug) values ($1, 'Com Espaço')", [salaoB]);
  });
});

/**
 * Teste 1 da seção 11: dois pedidos ao mesmo tempo, de verdade (duas conexões).
 * Precisa gravar um salão de mentira no banco (as conexões não enxergam a transação uma da outra);
 * tudo é apagado no final.
 */
describe("Teste 1: dois pedidos simultâneos para o mesmo horário", () => {
  const url = process.env.SUPABASE_DB_URL!;
  const prep = new Client({ connectionString: url });
  const c1 = new Client({ connectionString: url });
  const c2 = new Client({ connectionString: url });
  const ids = { usuario: randomUUID(), salao: "", prof: "", cliente: "", servico: "" };

  const pedido = async (c: Client) => {
    const ag = (
      await c.query("insert into public.agendamentos (salao_id, cliente_id, origem) values ($1, $2, 'online') returning id", [ids.salao, ids.cliente])
    ).rows[0].id;
    await c.query(
      `insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
       values ($1, $2, $3, $4, $5, $6, 5000)`,
      [ids.salao, ag, ids.servico, ids.prof, hora("10:00"), hora("10:30")],
    );
  };

  beforeAll(async () => {
    await Promise.all([prep.connect(), c1.connect(), c2.connect()]);
    await prep.query("insert into auth.users (id, aud, role, email) values ($1, 'authenticated', 'authenticated', $2)", [ids.usuario, `teste-${ids.usuario}@exemplo.test`]);
    await prep.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: ids.usuario, role: "authenticated" })]);
    ids.salao = (await prep.query("select public.criar_salao('Salão Teste Simultâneo') as id")).rows[0].id;
    await prep.query("select set_config('request.jwt.claims', '', false)");
    ids.prof = (await prep.query("insert into public.profissionais (salao_id, nome) values ($1, 'Profissional Teste') returning id", [ids.salao])).rows[0].id;
    ids.cliente = (await prep.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [ids.salao])).rows[0].id;
    const cat = (await prep.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [ids.salao])).rows[0].id;
    ids.servico = (
      await prep.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 30, 5000) returning id", [ids.salao, cat])
    ).rows[0].id;
  });

  afterAll(async () => {
    await c1.query("rollback").catch(() => {});
    await c2.query("rollback").catch(() => {});
    // Apaga o salão de mentira: todas as tabelas com salao_id, repetindo até as chaves estrangeiras deixarem.
    await prep.query(`
      do $$
      declare t text; restam int; volta int := 0;
      begin
        loop
          restam := 0;
          for t in select c.table_name from information_schema.columns c
                   join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
                   where c.table_schema = 'public' and c.column_name = 'salao_id' loop
            begin
              execute format('delete from public.%I where salao_id = %L', t, '${ids.salao}');
            exception when foreign_key_violation then restam := restam + 1;
            end;
          end loop;
          volta := volta + 1;
          exit when restam = 0 or volta > 10;
        end loop;
      end $$;`);
    await prep.query("delete from public.saloes where id = $1", [ids.salao]);
    await prep.query("delete from auth.users where id = $1", [ids.usuario]);
    await Promise.all([prep.end(), c1.end(), c2.end()]);
  });

  it("o segundo espera o primeiro e é recusado; só um fica gravado", async () => {
    await c1.query("begin");
    await c2.query("begin");
    await pedido(c1); // o primeiro grava (ainda sem confirmar)
    let segundoTerminou = false;
    const segundo = pedido(c2).then(
      () => ((segundoTerminou = true), null),
      (e: Error) => ((segundoTerminou = true), e.message),
    );
    await new Promise((r) => setTimeout(r, 500));
    expect(segundoTerminou).toBe(false); // está na fila, esperando o primeiro
    await c1.query("commit");
    expect(await segundo).toMatch(/acabou de ser ocupado/);
    await c2.query("rollback");

    const n = (
      await prep.query(
        "select count(*)::int n from public.agendamento_itens i join public.agendamentos a on a.id = i.agendamento_id where a.salao_id = $1 and a.situacao <> 'cancelado'",
        [ids.salao],
      )
    ).rows[0].n;
    expect(n).toBe(1);
  });

  it("dois pedidos disparados juntos para outro horário: só um grava", async () => {
    const tentativa = async (c: Client) => {
      await c.query("begin");
      try {
        const ag = (
          await c.query("insert into public.agendamentos (salao_id, cliente_id, origem) values ($1, $2, 'online') returning id", [ids.salao, ids.cliente])
        ).rows[0].id;
        await c.query(
          `insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos)
           values ($1, $2, $3, $4, $5, $6, 5000)`,
          [ids.salao, ag, ids.servico, ids.prof, hora("15:00"), hora("16:00")],
        );
        await c.query("commit");
        return "gravou";
      } catch {
        await c.query("rollback");
        return "recusado";
      }
    };
    const r = await Promise.all([tentativa(c1), tentativa(c2)]);
    expect(r.sort()).toEqual(["gravou", "recusado"]);
  });
});
