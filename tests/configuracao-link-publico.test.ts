/**
 * Agendamento online, item 4: configuração do link público (docs/agendamento-online.md, seção 5).
 * Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe } = novaConexao();

let donoA = "", donoB = "", recepA = "", profA = "", salaoA = "", salaoB = "";
/** Mensagem do erro de algo que deve falhar. */
const falha = async (sql: string, params: unknown[] = []) => (await deveFalhar(sql, params)).message;
const salvar = "select public.salvar_configuracao_online($1, $2::jsonb)";
const config = async (salao: string) => {
  await comoAdmin();
  return (await db.query("select * from public.configuracao_online where salao_id = $1", [salao])).rows[0];
};

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  donoB = await criarUsuario();
  recepA = await criarUsuario();
  profA = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão A");
  salaoB = await criarSalao(donoB, "Salão B");
  await colocarNaEquipe(salaoA, recepA, "recepcao");
  await colocarNaEquipe(salaoA, profA, "profissional");
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Salvar a configuração do link", () => {
  it("o dono cria a configuração: começa desligada, com os valores padrão", async () => {
    await como(donoA);
    await db.query(salvar, [salaoA, JSON.stringify({ slug: "  Salao-A-Link-Teste " })]);
    expect(await config(salaoA)).toMatchObject({
      slug: "salao-a-link-teste",
      ativo: false,
      passo_grade_min: 30,
      antecedencia_min_h: 2,
      janela_max_dias: 60,
      cancelamento_min_h: 24,
      mostrar_preco: true,
      agrupar_categoria: true,
    });
  });

  it("o dono liga o link e muda as regras; vai para o registro de atividades", async () => {
    await como(donoA);
    await db.query(salvar, [
      salaoA,
      JSON.stringify({ slug: "salao-a-link-teste", ativo: true, passo_grade_min: 15, antecedencia_min_h: 4, janela_max_dias: 30, cancelamento_min_h: 12, mostrar_preco: false, agrupar_categoria: false }),
    ]);
    expect(await config(salaoA)).toMatchObject({ ativo: true, passo_grade_min: 15, antecedencia_min_h: 4, janela_max_dias: 30, cancelamento_min_h: 12, mostrar_preco: false, agrupar_categoria: false });
    const n = (await db.query("select count(*)::int n from public.audit_log where salao_id = $1 and entidade = 'configuracao_online'", [salaoA])).rows[0].n;
    expect(n).toBe(2);
  });

  it("salvar sem mudar nada não cria linha nova no registro", async () => {
    await como(donoA);
    await db.query(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste", ativo: true })]);
    await comoAdmin();
    const n = (await db.query("select count(*)::int n from public.audit_log where salao_id = $1 and entidade = 'configuracao_online'", [salaoA])).rows[0].n;
    expect(n).toBe(2);
  });

  it("recepção, profissional, dono de outro salão e visitante não conseguem", async () => {
    for (const quem of [recepA, profA, donoB]) {
      await como(quem);
      await deveFalhar(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste", ativo: false })]);
    }
    await como(null);
    await deveFalhar(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste", ativo: false })]);
    expect((await config(salaoA)).ativo).toBe(true);
  });

  it("valores fora do permitido são recusados com mensagem clara", async () => {
    await como(donoA);
    for (const errado of [
      { slug: "a" },
      { slug: "com espaço" },
      { slug: "salao--duplo" },
      { slug: "salao-a-link-teste", passo_grade_min: 25 },
      { slug: "salao-a-link-teste", antecedencia_min_h: -1 },
      { slug: "salao-a-link-teste", janela_max_dias: 0 },
      { slug: "salao-a-link-teste", ativo: "talvez" },
    ]) {
      const erro = await falha(salvar, [salaoA, JSON.stringify(errado)]);
      expect(erro).toMatch(/inválid|permitido/);
    }
  });
});

describe("Endereço (slug)", () => {
  it("outro salão não pode usar um endereço em uso", async () => {
    await como(donoB);
    const erro = await falha(salvar, [salaoB, JSON.stringify({ slug: "salao-a-link-teste" })]);
    expect(erro).toMatch(/em uso/);
  });

  it("trocar o endereço guarda o antigo por 90 dias, reservado para o salão", async () => {
    await como(donoA);
    await db.query(salvar, [salaoA, JSON.stringify({ slug: "salao-a-novo-teste" })]);
    await comoAdmin();
    const antigos = (await db.query("select slug, salao_id, (valido_ate - now()) > interval '89 days' as dura from public.configuracao_online_slugs_antigos where salao_id = $1", [salaoA])).rows;
    expect(antigos).toEqual([{ slug: "salao-a-link-teste", salao_id: salaoA, dura: true }]);
    await como(donoB);
    expect(await falha(salvar, [salaoB, JSON.stringify({ slug: "salao-a-link-teste" })])).toMatch(/em uso/);
  });

  it("voltar ao endereço antigo tira ele da lista de antigos", async () => {
    await como(donoA);
    await db.query(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste" })]);
    await comoAdmin();
    const antigos = (await db.query("select slug from public.configuracao_online_slugs_antigos where salao_id = $1 order by slug", [salaoA])).rows;
    expect(antigos).toEqual([{ slug: "salao-a-novo-teste" }]);
  });

  it("endereço antigo vencido fica livre para outro salão", async () => {
    await comoAdmin();
    await db.query("update public.configuracao_online_slugs_antigos set valido_ate = now() - interval '1 minute' where slug = 'salao-a-novo-teste'");
    await como(donoB);
    await db.query(salvar, [salaoB, JSON.stringify({ slug: "salao-a-novo-teste" })]);
    expect((await config(salaoB)).slug).toBe("salao-a-novo-teste");
    expect((await db.query("select count(*)::int n from public.configuracao_online_slugs_antigos where slug = 'salao-a-novo-teste'")).rows[0].n).toBe(0);
  });
});

describe("Logomarca", () => {
  const arquivo = (salao: string, nome = "logo-1.png") => `${salao}/${nome}`;
  const enviar = "insert into storage.objects (bucket_id, name, owner_id) values ('logos', $1, $2)";

  it("o dono envia a logomarca na pasta do próprio salão e grava na configuração", async () => {
    await como(donoA);
    await db.query(enviar, [arquivo(salaoA), donoA]);
    await db.query(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste", logo_path: arquivo(salaoA) })]);
    expect((await config(salaoA)).logo_path).toBe(arquivo(salaoA));
  });

  it("ninguém envia na pasta de outro salão, nem a recepção na do próprio", async () => {
    await como(donoB);
    await deveFalhar(enviar, [arquivo(salaoA, "invasao.png"), donoB]);
    await como(recepA);
    await deveFalhar(enviar, [arquivo(salaoA, "recepcao.png"), recepA]);
    await como(donoA);
    await deveFalhar(enviar, ["nao-e-salao/logo.png", donoA]);
  });

  it("dono de outro salão não vê nem troca a logomarca", async () => {
    await como(donoB);
    expect((await db.query("select count(*)::int n from storage.objects where bucket_id = 'logos' and name = $1", [arquivo(salaoA)])).rows[0].n).toBe(0);
    // (Apagar direto no banco o Supabase não deixa ninguém; o teste é trocar o arquivo.)
    const r = await db.query("update storage.objects set name = $2 where bucket_id = 'logos' and name = $1", [arquivo(salaoA), arquivo(salaoB, "roubada.png")]);
    expect(r.rowCount).toBe(0);
    await comoAdmin();
    expect((await db.query("select count(*)::int n from storage.objects where bucket_id = 'logos' and name = $1", [arquivo(salaoA)])).rows[0].n).toBe(1);
  });

  it("a configuração só aceita arquivo da pasta do próprio salão", async () => {
    await como(donoA);
    for (const caminho of [arquivo(salaoB), `${salaoA}/../${salaoB}/x.png`, "outro/x.png"]) {
      expect(await falha(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste", logo_path: caminho })])).toMatch(/inválid/);
    }
    await db.query(salvar, [salaoA, JSON.stringify({ slug: "salao-a-link-teste", logo_path: "" })]);
    expect((await config(salaoA)).logo_path).toBeNull();
  });
});

describe("Isolamento", () => {
  it("cada salão só vê a própria configuração; visitante não vê nenhuma", async () => {
    await como(donoA);
    expect((await db.query("select salao_id from public.configuracao_online")).rows).toEqual([{ salao_id: salaoA }]);
    await como(donoB);
    expect((await db.query("select salao_id from public.configuracao_online")).rows).toEqual([{ salao_id: salaoB }]);
    await como(null);
    await deveFalhar("select * from public.configuracao_online");
  });
});
