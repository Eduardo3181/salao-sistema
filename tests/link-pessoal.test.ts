/**
 * Agendamento online, item 7: link pessoal da cliente (ver, desmarcar e remarcar dentro do prazo).
 * Inclui a seção 11, teste 9: desmarcar fora do prazo é bloqueado com mensagem clara.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, comoServidor, deveFalhar, criarUsuario, criarSalao, marcarTodosOsServicos } = novaConexao();

let donoA = "", donoB = "", salaoA = "", salaoB = "";
let ana = "", bia = "", beto = "", corte = "", escova = "", corteB = "";
const SLUG = "salao-link-pessoal-teste";
const SLUG_B = "salao-b-link-pessoal-teste";
// 3 dias à frente: dentro do prazo com 24 h, fora do prazo com 168 h (o máximo permitido).
const DIA = new Date(Date.now() + 3 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const as = (hhmm: string, dia = DIA) => `${dia}T${hhmm}:00-03:00`;
// Outros dias (4 e 5 dias à frente), para um teste não ocupar o horário de outro.
const diaMais = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const as2 = (hhmm: string) => as(hhmm, diaMais(4));
const as3 = (hhmm: string) => as(hhmm, diaMais(5));
let telSeq = 0;

async function agendar(o: { servicos?: string[]; prof?: string; inicio?: string; slug?: string } = {}) {
  await comoServidor();
  telSeq += 1;
  const r = await db.query("select public.link_agendar($1, $2::uuid[], $3, $4, 'Cliente Fictícia', $5, $6) as r", [
    o.slug ?? SLUG,
    o.servicos ?? [corte],
    o.prof ?? ana,
    o.inicio ?? as("10:00"),
    `119700000${String(telSeq).padStart(2, "0")}`,
    `aparelho-${telSeq}`,
  ]);
  return r.rows[0].r as { agendamento_id: string; token: string; pendente: boolean };
}
const ver = async (token: string) => {
  await comoServidor();
  return (await db.query("select public.link_meu_horario($1) as r", [token])).rows[0].r;
};
const prazo = async (horas: number, salao = salaoA) => {
  await comoAdmin();
  await db.query("update public.configuracao_online set cancelamento_min_h = $2 where salao_id = $1", [salao, horas]);
};
const situacao = async (id: string) => {
  await comoAdmin();
  return (await db.query("select situacao, motivo_cancelamento, link_token_hash is not null as com_link from public.agendamentos where id = $1", [id])).rows[0];
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão Link Pessoal");
  salaoB = await criarSalao(donoB, "Salão B Link Pessoal");
  await comoAdmin();
  const prof = async (salao: string, nome: string) =>
    (await db.query("insert into public.profissionais (salao_id, nome) values ($1, $2) returning id", [salao, nome])).rows[0].id as string;
  ana = await prof(salaoA, "Ana Teste");
  bia = await prof(salaoA, "Bia Teste");
  beto = await prof(salaoB, "Beto do B");
  const cat = async (s: string) => (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [s])).rows[0].id;
  const catA = await cat(salaoA);
  const serv = async (s: string, c: string, nome: string, dur: number) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, $4, 8000) returning id", [s, c, nome, dur]))
      .rows[0].id as string;
  corte = await serv(salaoA, catA, "Corte", 30);
  escova = await serv(salaoA, catA, "Escova", 60);
  corteB = await serv(salaoB, await cat(salaoB), "Corte do B", 30);
  await marcarTodosOsServicos(salaoA, salaoB);
  for (const s of [salaoA, salaoB])
    for (let d = 0; d < 7; d++) await db.query("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha) values ($1, $2, '09:00', '18:00')", [s, d]);
  await db.query(
    "insert into public.configuracao_online (salao_id, slug, ativo, antecedencia_min_h, cancelamento_min_h, mostrar_preco) values ($1, $2, true, 0, 24, true), ($3, $4, true, 0, 24, true)",
    [salaoA, SLUG, salaoB, SLUG_B],
  );
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Link pessoal da cliente", () => {
  it("o pedido devolve um código longo; o banco guarda só o resumo (hash), nunca o código", async () => {
    const r = await agendar({ servicos: [corte, escova] });
    expect(r.token).toMatch(/^[0-9a-f]{64}$/);
    await comoAdmin();
    const a = (await db.query("select link_token_hash, link_valido_ate > now() + interval '3 days' as vale from public.agendamentos where id = $1", [r.agendamento_id]))
      .rows[0];
    expect(a.vale).toBe(true);
    expect(a.link_token_hash).not.toContain(r.token);
    const achou = (await db.query("select count(*)::int n from public.agendamentos a where to_jsonb(a)::text like '%' || $1 || '%'", [r.token])).rows[0].n;
    expect(achou).toBe(0);
  });

  it("mostra salão, serviços, profissional, data e prazo — sem nome nem celular da cliente", async () => {
    const r = await agendar({ servicos: [corte, escova], inicio: as("13:00") });
    const v = await ver(r.token);
    expect(v).toMatchObject({ situacao: "ok", salao: "Salão Link Pessoal", slug: SLUG, estado: "agendado", pode_alterar: true, cancelamento_min_h: 24, total_centavos: 16000 });
    expect(v.itens.map((i: { servico: string; profissional: string }) => [i.servico, i.profissional])).toEqual([
      ["Corte", "Ana Teste"],
      ["Escova", "Ana Teste"],
    ]);
    const texto = JSON.stringify(v);
    expect(texto).not.toContain("Cliente Fictícia");
    expect(texto).not.toContain("11970000");
  });

  it("código errado, inventado ou vencido: não mostra nada", async () => {
    const r = await agendar({ inicio: as("15:00") });
    expect((await ver("x")).situacao).toBe("invalido");
    expect((await ver("0".repeat(64))).situacao).toBe("invalido");
    expect((await ver(r.token.slice(0, 63) + (r.token.endsWith("a") ? "b" : "a"))).situacao).toBe("invalido");
    await comoAdmin();
    await db.query("update public.agendamentos set link_valido_ate = now() - interval '1 minute' where id = $1", [r.agendamento_id]);
    expect((await ver(r.token)).situacao).toBe("invalido");
    await comoServidor();
    expect((await deveFalhar("select public.link_cancelar($1, 'ap')", [r.token])).message).toMatch(/não vale mais/);
  });

  it("só o servidor do sistema chama: visitante e equipe não", async () => {
    const r = await agendar({ inicio: as("16:00") });
    for (const quem of [null, donoA]) {
      await como(quem);
      await deveFalhar("select public.link_meu_horario($1)", [r.token]);
      await deveFalhar("select public.link_cancelar($1, 'ap')", [r.token]);
      await deveFalhar("select public.link_remarcar($1, $2, $3, 'ap')", [r.token, ana, as("17:00")]);
    }
  });

  it("teste 9: desmarcar fora do prazo é bloqueado, com mensagem clara", async () => {
    const r = await agendar({ inicio: as("09:00") });
    await prazo(168); // 7 dias: o horário (daqui a 3 dias) já está dentro do prazo-limite
    expect((await ver(r.token)).pode_alterar).toBe(false);
    await comoServidor();
    const e = await deveFalhar("select public.link_cancelar($1, 'ap')", [r.token]);
    expect(e.message).toBe("Fora do prazo: pelo link, só dá para desmarcar ou remarcar até 168 horas antes do horário. Fale com o salão.");
    expect((await deveFalhar("select public.link_remarcar($1, $2, $3, 'ap')", [r.token, ana, as("17:00")])).message).toMatch(/Fora do prazo/);
    expect(await situacao(r.agendamento_id)).toMatchObject({ situacao: "agendado", com_link: true });
    await prazo(24);
  });

  it("desmarcar dentro do prazo: cancela como 'cliente desmarcou' e registra de onde", async () => {
    const r = await agendar({ prof: bia, inicio: as("09:00") });
    await comoServidor();
    await db.query("select public.link_cancelar($1, 'aparelho-cancela')", [r.token]);
    expect(await situacao(r.agendamento_id)).toMatchObject({ situacao: "cancelado", motivo_cancelamento: "cliente_desmarcou" });
    const reg = (await db.query("select acao from public.pedidos_online where agendamento_id = $1 order by em, acao", [r.agendamento_id])).rows.map((x) => x.acao);
    expect(reg).toEqual(["agendar", "cancelar"]);
    const audit = (await db.query("select count(*)::int n from public.audit_log where entidade = 'agendamentos' and entidade_id = $1 and depois->>'situacao' = 'cancelado'", [r.agendamento_id])).rows[0].n;
    expect(audit).toBe(1);
    // A cliente ainda vê o horário (como desmarcado), mas não altera mais.
    const v = await ver(r.token);
    expect(v).toMatchObject({ estado: "cancelado", pode_alterar: false });
    await comoServidor();
    expect((await deveFalhar("select public.link_cancelar($1, 'ap')", [r.token])).message).toMatch(/não pode mais ser alterado/);
  });

  it("horário que já foi atendido (chegou): não desmarca pelo link", async () => {
    const r = await agendar({ prof: bia, inicio: as("11:00") });
    await comoAdmin();
    await db.query("update public.agendamentos set situacao = 'chegou' where id = $1", [r.agendamento_id]);
    await comoServidor();
    expect((await deveFalhar("select public.link_cancelar($1, 'ap')", [r.token])).message).toMatch(/não pode mais ser alterado/);
  });

  it("remarcar: desmarca o antigo, grava o novo com os mesmos serviços e o mesmo link mostra o novo", async () => {
    const r = await agendar({ servicos: [escova, corte], inicio: as2("12:00") });
    await comoServidor();
    const n = (await db.query("select public.link_remarcar($1, $2, $3, 'aparelho-remarca') as r", [r.token, bia, as2("14:30")])).rows[0].r;
    expect(n.agendamento_id).not.toBe(r.agendamento_id);
    expect(await situacao(r.agendamento_id)).toMatchObject({ situacao: "cancelado", motivo_cancelamento: "cliente_desmarcou", com_link: false });
    expect(await situacao(n.agendamento_id)).toMatchObject({ situacao: "agendado", com_link: true });
    const v = await ver(r.token);
    expect(v.itens.map((i: { servico: string; profissional: string }) => [i.servico, i.profissional])).toEqual([
      ["Escova", "Bia Teste"],
      ["Corte", "Bia Teste"],
    ]);
    expect(new Date(v.inicio).toISOString()).toBe(new Date(as2("14:30")).toISOString());
    await comoAdmin();
    const novo = (await db.query("select origem, cliente_id, aceite_privacidade_em is not null as aceite from public.agendamentos where id = $1", [n.agendamento_id])).rows[0];
    const velho = (await db.query("select cliente_id from public.agendamentos where id = $1", [r.agendamento_id])).rows[0];
    expect(novo).toMatchObject({ origem: "online", cliente_id: velho.cliente_id, aceite: true });
  });

  it("remarcar pode usar um horário que se sobrepõe ao antigo (ele é liberado antes)", async () => {
    const r = await agendar({ servicos: [escova], prof: ana, inicio: as2("16:00") }); // 16:00 às 17:00
    await comoServidor();
    await db.query("select public.link_remarcar($1, $2, $3, 'ap')", [r.token, ana, as2("16:30")]);
    expect(new Date((await ver(r.token)).inicio).toISOString()).toBe(new Date(as2("16:30")).toISOString());
  });

  it("remarcar para horário ocupado: recusa e nada muda", async () => {
    const ocupa = await agendar({ prof: bia, inicio: as2("10:00") });
    const r = await agendar({ prof: ana, inicio: as2("10:30") });
    await comoServidor();
    const e = await deveFalhar("select public.link_remarcar($1, $2, $3, 'ap')", [r.token, bia, as2("10:00")]);
    expect(e.message).toMatch(/não está mais disponível/);
    expect(await situacao(r.agendamento_id)).toMatchObject({ situacao: "agendado", com_link: true });
    expect(await situacao(ocupa.agendamento_id)).toMatchObject({ situacao: "agendado" });
  });

  it("remarcar segue a escolha do salão: com 'aguardando', o novo entra pendente", async () => {
    const r = await agendar({ prof: bia, inicio: as3("15:00") });
    await comoAdmin();
    await db.query("update public.configuracao_online set pedido_entra = 'aguardando' where salao_id = $1", [salaoA]);
    await comoServidor();
    const n = (await db.query("select public.link_remarcar($1, $2, $3, 'ap') as r", [r.token, bia, as3("15:30")])).rows[0].r;
    expect(n.pendente).toBe(true);
    expect((await ver(r.token)).pendente).toBe(true);
    await comoAdmin();
    await db.query("update public.configuracao_online set pedido_entra = 'agendado' where salao_id = $1", [salaoA]);
  });

  it("link do salão desligado: ainda dá para ver e desmarcar, mas não remarcar", async () => {
    const r = await agendar({ prof: bia, inicio: as3("17:00") });
    await comoAdmin();
    await db.query("update public.configuracao_online set ativo = false where salao_id = $1", [salaoA]);
    expect((await ver(r.token)).link_ativo).toBe(false);
    await comoServidor();
    expect((await deveFalhar("select public.link_remarcar($1, $2, $3, 'ap')", [r.token, bia, as3("17:30")])).message).toMatch(/fechado/);
    await db.query("select public.link_cancelar($1, 'ap')", [r.token]);
    expect(await situacao(r.agendamento_id)).toMatchObject({ situacao: "cancelado" });
    await comoAdmin();
    await db.query("update public.configuracao_online set ativo = true where salao_id = $1", [salaoA]);
  });

  it("isolamento: o link de um salão só mostra e só remarca dentro daquele salão", async () => {
    const b = await agendar({ slug: SLUG_B, servicos: [corteB], prof: beto, inicio: as("10:00") });
    const v = await ver(b.token);
    expect(v.salao).toBe("Salão B Link Pessoal");
    expect(JSON.stringify(v)).not.toContain("Salão Link Pessoal\"");
    await comoServidor();
    // Profissional de outro salão: recusado, nada muda.
    expect((await deveFalhar("select public.link_remarcar($1, $2, $3, 'ap')", [b.token, ana, as("11:00")])).message).toMatch(/não está mais disponível/);
    expect(await situacao(b.agendamento_id)).toMatchObject({ situacao: "agendado", com_link: true });
    // A equipe de um salão não lê os agendamentos do outro (e o resumo do link não é o link).
    await como(donoA);
    expect((await db.query("select count(*)::int n from public.agendamentos where id = $1", [b.agendamento_id])).rows[0].n).toBe(0);
    await como(donoB);
    expect((await db.query("select count(*)::int n from public.agendamentos where id = $1", [b.agendamento_id])).rows[0].n).toBe(1);
  });
});
