/**
 * Pedido da dona (13/12/2026): o dono escolhe quais serviços aparecem no agendamento online.
 * Serviço fora do link não aparece na página, não tem horário e não entra por pedido direto.
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, comoServidor, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe, marcarTodosOsServicos } = novaConexao();

let dono = "", recep = "", donoB = "", salao = "", ana = "", luzes = "", corte = "";
const SLUG = "salao-servicos-no-link-teste";
const DIA = new Date(Date.now() + 3 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

const pagina = async () => {
  await como(null);
  return (await db.query("select public.link_salao($1) as r", [SLUG])).rows[0].r;
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  dono = await criarUsuario();
  recep = await criarUsuario();
  donoB = await criarUsuario();
  salao = await criarSalao(dono, "Salão Serviços no Link");
  await criarSalao(donoB, "Outro Salão");
  await colocarNaEquipe(salao, recep, "recepcao");
  await comoAdmin();
  ana = (await db.query("insert into public.profissionais (salao_id, nome) values ($1, 'Ana Teste') returning id", [salao])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salao])).rows[0].id;
  const serv = async (nome: string) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, $3, 60, 9000) returning id", [salao, cat, nome])).rows[0].id as string;
  luzes = await serv("Luzes");
  corte = await serv("Corte");
  await marcarTodosOsServicos(salao);
  for (let d = 0; d < 7; d++) await db.query("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha) values ($1, $2, '09:00', '18:00')", [salao, d]);
  await db.query("insert into public.configuracao_online (salao_id, slug, ativo, antecedencia_min_h) values ($1, $2, true, 0)", [salao, SLUG]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Serviços que aparecem no link", () => {
  it("serviço novo aparece no link (padrão)", async () => {
    const p = await pagina();
    expect(p.servicos.map((s: { nome: string }) => s.nome).sort()).toEqual(["Corte", "Luzes"]);
  });

  it("só o dono tira o serviço do link; recepção e outro salão não", async () => {
    await como(recep);
    await db.query("update public.servicos set mostrar_no_link = false where id = $1", [luzes]);
    await como(donoB);
    await db.query("update public.servicos set mostrar_no_link = false where id = $1", [luzes]);
    await comoAdmin();
    expect((await db.query("select mostrar_no_link from public.servicos where id = $1", [luzes])).rows[0].mostrar_no_link).toBe(true);
    await como(dono);
    await db.query("update public.servicos set mostrar_no_link = false where id = $1", [luzes]);
    await comoAdmin();
    expect((await db.query("select mostrar_no_link from public.servicos where id = $1", [luzes])).rows[0].mostrar_no_link).toBe(false);
  });

  it("fora do link: some da página e da lista da profissional, sem horários", async () => {
    const p = await pagina();
    expect(p.servicos.map((s: { nome: string }) => s.nome)).toEqual(["Corte"]);
    expect(p.profissionais[0].servicos.map((s: { id: string }) => s.id)).toEqual([corte]);
    await como(null);
    const h = await db.query("select * from public.link_horarios($1, $2::uuid[], $3::date, null)", [SLUG, [luzes], DIA]);
    expect(h.rowCount).toBe(0);
    const ok = await db.query("select * from public.link_horarios($1, $2::uuid[], $3::date, null)", [SLUG, [corte], DIA]);
    expect(ok.rowCount).toBeGreaterThan(0);
  });

  it("pedido direto com serviço fora do link é recusado", async () => {
    await comoServidor();
    const e = await deveFalhar("select public.link_agendar($1, $2::uuid[], $3, $4, 'Cliente Fictícia', '11977770000', 'ap')", [SLUG, [luzes], ana, `${DIA}T10:00:00-03:00`]);
    expect(e.message).toMatch(/não está mais disponível/);
  });

  it("continua na agenda interna (só sai do link)", async () => {
    await comoAdmin();
    expect((await db.query("select ativo from public.servicos where id = $1", [luzes])).rows[0].ativo).toBe(true);
  });
});
