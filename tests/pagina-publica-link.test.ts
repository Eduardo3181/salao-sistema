/**
 * Agendamento online, item 5: dados da página pública (sem login).
 * Seção 11: teste 8 (a página de um salão não mostra dados de outro) e 10 (profissional fora do link não aparece).
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao } = novaConexao();

let salaoA = "", salaoB = "";
let ana = "", bia = "", carla = "", beto = "";
let corte = "", coloracao = "", inativo = "", corteB = "";
const SLUG_A = "salao-a-publico-teste";
const SLUG_B = "salao-b-publico-teste";
// Daqui a 7 dias (Brasília): dentro da janela e longe da antecedência mínima.
const DIA = new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

const pagina = async (slug: string) => (await db.query("select public.link_salao($1) as r", [slug])).rows[0].r;
const horarios = async (slug: string, servicos: string[], prof: string | null = null) =>
  (await db.query("select profissional_id as prof, inicio from public.link_horarios($1, $2::uuid[], $3::date, $4)", [slug, servicos, DIA, prof])).rows as {
    prof: string;
    inicio: Date;
  }[];

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  const donoA = await criarUsuario();
  const donoB = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A Público");
  salaoB = await criarSalao(donoB, "Salão B Público");
  await comoAdmin();
  const prof = async (salao: string, nome: string, tipo = "profissional", link = true) =>
    (await db.query("insert into public.profissionais (salao_id, nome, tipo, mostrar_no_link) values ($1, $2, $3, $4) returning id", [salao, nome, tipo, link])).rows[0]
      .id as string;
  ana = await prof(salaoA, "Ana Teste");
  bia = await prof(salaoA, "Bia Escondida", "profissional", false);
  carla = await prof(salaoA, "Carla Assistente", "assistente");
  beto = await prof(salaoB, "Beto do B");
  const cat = async (salao: string) => (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salao])).rows[0].id;
  const catA = await cat(salaoA);
  const catB = await cat(salaoB);
  const serv = async (salao: string, c: string, nome: string, ativo = true) =>
    (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos, ativo) values ($1, $2, $3, 30, 8000, $4) returning id", [salao, c, nome, ativo]))
      .rows[0].id as string;
  corte = await serv(salaoA, catA, "Corte");
  coloracao = await serv(salaoA, catA, "Coloração");
  inativo = await serv(salaoA, catA, "Serviço Antigo", false);
  corteB = await serv(salaoB, catB, "Corte do B");
  // Ana faz só o corte (com preço próprio); a coloração só a Bia (que não aparece no link) faz.
  await db.query("delete from public.profissional_servicos where salao_id in ($1, $2)", [salaoA, salaoB]);
  await db.query("insert into public.profissional_servicos (salao_id, profissional_id, servico_id, preco_centavos) values ($1, $2, $3, 9500)", [salaoA, ana, corte]);
  for (const s of [corte, coloracao]) await db.query("insert into public.profissional_servicos (salao_id, profissional_id, servico_id) values ($1, $2, $3)", [salaoA, bia, s]);
  await db.query("insert into public.profissional_servicos (salao_id, profissional_id, servico_id) values ($1, $2, $3)", [salaoA, carla, corte]);
  await db.query("insert into public.profissional_servicos (salao_id, profissional_id, servico_id) values ($1, $2, $3)", [salaoB, beto, corteB]);
  // Os dois salões abrem todos os dias, 9h às 18h.
  for (const s of [salaoA, salaoB])
    for (let d = 0; d < 7; d++)
      await db.query("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha) values ($1, $2, '09:00', '18:00')", [s, d]);
  await db.query("insert into public.configuracao_online (salao_id, slug, ativo) values ($1, $2, true), ($3, $4, true)", [salaoA, SLUG_A, salaoB, SLUG_B]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Página do salão (visitante, sem login)", () => {
  it("mostra nome, serviços e profissionais só deste salão", async () => {
    await como(null);
    const p = await pagina(SLUG_A);
    expect(p).toMatchObject({ situacao: "ativo", nome: "Salão A Público", mostrar_preco: true });
    expect(p.servicos).toEqual([{ id: corte, nome: "Corte", categoria: "Cabelo", duracao_min: 30, preco_centavos: 8000 }]);
    expect(p.profissionais).toEqual([{ id: ana, nome: "Ana Teste", servicos: [{ id: corte, duracao_min: null, preco_centavos: 9500 }] }]);
    expect(JSON.stringify(p)).not.toContain(salaoB);
    expect(JSON.stringify(p)).not.toContain("Beto");
  });

  it("teste 10: profissional com 'mostrar no link' desligado não aparece (nem o serviço que só ela faz); assistente também não", async () => {
    await como(null);
    const texto = JSON.stringify(await pagina(SLUG_A));
    for (const escondido of ["Bia Escondida", "Carla Assistente", "Coloração", "Serviço Antigo"]) expect(texto).not.toContain(escondido);
    expect(await horarios(SLUG_A, [corte], bia)).toEqual([]);
    expect(await horarios(SLUG_A, [coloracao])).toEqual([]);
    expect(await horarios(SLUG_A, [inativo])).toEqual([]);
    // Na agenda interna a Bia continua existindo.
    await comoAdmin();
    expect((await db.query("select ativo from public.profissionais where id = $1", [bia])).rows[0].ativo).toBe(true);
  });

  it("horários livres: só da Ana, e no dia escolhido", async () => {
    await como(null);
    const h = await horarios(SLUG_A, [corte]);
    expect(h.length).toBeGreaterThan(0);
    expect(new Set(h.map((x) => x.prof))).toEqual(new Set([ana]));
    const dias = new Set(h.map((x) => x.inicio.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })));
    expect(dias).toEqual(new Set([DIA]));
  });

  it("teste 8: pelo endereço de um salão não se chega a serviços nem profissionais de outro", async () => {
    await como(null);
    expect(await horarios(SLUG_A, [corteB])).toEqual([]);
    expect(await horarios(SLUG_A, [corteB], beto)).toEqual([]);
    expect(await horarios(SLUG_A, [corte], beto)).toEqual([]);
    expect(await horarios(SLUG_B, [corte])).toEqual([]);
    expect((await horarios(SLUG_B, [corteB])).length).toBeGreaterThan(0);
  });

  it("visitante continua sem ler as tabelas direto", async () => {
    await como(null);
    for (const t of ["servicos", "profissionais", "profissional_servicos", "configuracao_online", "agendamentos", "clientes"]) await deveFalhar(`select * from public.${t}`);
  });

  it("carrinho vazio ou grande demais: nenhum horário", async () => {
    await como(null);
    expect(await horarios(SLUG_A, [])).toEqual([]);
    expect(await horarios(SLUG_A, Array(11).fill(corte))).toEqual([]);
  });
});

describe("Situações do link", () => {
  it("preço escondido quando o salão escolhe não mostrar", async () => {
    await comoAdmin();
    await db.query("update public.configuracao_online set mostrar_preco = false where salao_id = $1", [salaoA]);
    await como(null);
    const p = await pagina(SLUG_A);
    expect(p.servicos[0].preco_centavos).toBeNull();
    expect(p.profissionais[0].servicos[0].preco_centavos).toBeNull();
    await comoAdmin();
    await db.query("update public.configuracao_online set mostrar_preco = true where salao_id = $1", [salaoA]);
  });

  it("link desligado: só nome e logomarca, nenhum serviço nem horário", async () => {
    await comoAdmin();
    await db.query("update public.configuracao_online set ativo = false where salao_id = $1", [salaoA]);
    await como(null);
    const p = await pagina(SLUG_A);
    expect(Object.keys(p).sort()).toEqual(["logo_path", "nome", "situacao"]);
    expect(p.situacao).toBe("desligado");
    expect(await horarios(SLUG_A, [corte])).toEqual([]);
    await comoAdmin();
    await db.query("update public.configuracao_online set ativo = true where salao_id = $1", [salaoA]);
  });

  it("salão suspenso: link desligado", async () => {
    await comoAdmin();
    await db.query("update public.saloes set status = 'suspenso' where id = $1", [salaoB]);
    await como(null);
    expect((await pagina(SLUG_B)).situacao).toBe("desligado");
    expect(await horarios(SLUG_B, [corteB])).toEqual([]);
    await comoAdmin();
    await db.query("update public.saloes set status = 'ativo' where id = $1", [salaoB]);
  });

  it("endereço antigo leva ao novo; vencido ou desconhecido: não encontrado", async () => {
    await comoAdmin();
    await db.query("insert into public.configuracao_online_slugs_antigos (slug, salao_id, valido_ate) values ('a-antigo-teste', $1, now() + interval '1 day'), ('a-vencido-teste', $1, now() - interval '1 day')", [salaoA]);
    await como(null);
    expect(await pagina("A-Antigo-Teste")).toEqual({ situacao: "redirecionar", slug_atual: SLUG_A });
    expect(await pagina("a-vencido-teste")).toEqual({ situacao: "nao_encontrado" });
    expect(await pagina("nao-existe-teste")).toEqual({ situacao: "nao_encontrado" });
    expect(await pagina("x".repeat(500))).toEqual({ situacao: "nao_encontrado" });
  });
});
