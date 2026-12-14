/**
 * Agendamento online, item 8 (parte 1): dados da mensagem pronta do WhatsApp e link pessoal guardado.
 * Decisões da dona (12/12/2026): guardar o código do link (protegido) para reenviar; todos os horários
 * podem levar o link. Roda no banco de TESTE dentro de uma transação desfeita no final.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, comoServidor, deveFalhar, criarUsuario, criarSalao, colocarNaEquipe, marcarTodosOsServicos } = novaConexao();

let donoA = "", recepA = "", profA = "", donoB = "", salaoA = "", ana = "", bia = "", corte = "", clienteInterna = "";
const SLUG = "salao-mensagem-teste";
const dia = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const as = (hhmm: string, n = 3) => `${dia(n)}T${hhmm}:00-03:00`;
let seq = 0;

const mensagem = async (quem: string | null, id: string) => {
  await como(quem);
  return (await db.query("select public.mensagem_do_agendamento($1) as r", [id])).rows[0].r;
};
async function agendarOnline(inicio: string, prof = ana) {
  await comoServidor();
  seq += 1;
  return (
    await db.query("select public.link_agendar($1, $2::uuid[], $3, $4, 'Cliente Fictícia', $5, $6) as r", [SLUG, [corte], prof, inicio, `119600000${String(seq).padStart(2, "0")}`, `ap-${seq}`])
  ).rows[0].r as { agendamento_id: string; token: string };
}
/** Horário marcado pela equipe (origem interna). */
async function agendarInterno(inicio: string, prof = bia) {
  await comoAdmin();
  const ag = (await db.query("insert into public.agendamentos (salao_id, cliente_id) values ($1, $2) returning id", [salaoA, clienteInterna])).rows[0].id as string;
  await db.query(
    "insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos) values ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + interval '30 minutes', 5000)",
    [salaoA, ag, corte, prof, inicio],
  );
  return ag;
}

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  donoA = await criarUsuario();
  recepA = await criarUsuario();
  profA = await criarUsuario();
  donoB = await criarUsuario();
  salaoA = await criarSalao(donoA, "Salão Mensagem");
  await criarSalao(donoB, "Salão B Mensagem");
  await colocarNaEquipe(salaoA, recepA, "recepcao");
  await colocarNaEquipe(salaoA, profA, "profissional");
  await comoAdmin();
  const prof = async (nome: string) => (await db.query("insert into public.profissionais (salao_id, nome) values ($1, $2) returning id", [salaoA, nome])).rows[0].id as string;
  ana = await prof("Ana Teste");
  bia = await prof("Bia Teste");
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salaoA])).rows[0].id;
  corte = (await db.query("insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos) values ($1, $2, 'Corte', 30, 5000) returning id", [salaoA, cat])).rows[0].id;
  await marcarTodosOsServicos(salaoA);
  for (let d = 0; d < 7; d++) await db.query("insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha) values ($1, $2, '09:00', '18:00')", [salaoA, d]);
  await db.query("insert into public.configuracao_online (salao_id, slug, ativo, antecedencia_min_h, cancelamento_min_h) values ($1, $2, true, 0, 12)", [salaoA, SLUG]);
  clienteInterna = (await db.query("insert into public.clientes (salao_id, nome, telefone) values ($1, 'Cliente Interna Teste', '11955554444') returning id", [salaoA])).rows[0].id;
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Mensagem pronta do WhatsApp", () => {
  it("horário do link: a mensagem usa o MESMO link que a cliente recebeu", async () => {
    const r = await agendarOnline(as("10:00"));
    const m = await mensagem(donoA, r.agendamento_id);
    expect(m).toMatchObject({ salao: "Salão Mensagem", cliente: "Cliente Fictícia", situacao: "agendado", cancelamento_min_h: 12, token: r.token });
    expect(m.itens).toHaveLength(1);
    expect(m.itens[0]).toMatchObject({ servico: "Corte", profissional: "Ana Teste" });
  });

  it("horário marcado pela equipe: cria o link na primeira vez e repete o mesmo depois; a cliente consegue usar", async () => {
    const ag = await agendarInterno(as("11:00"));
    const m1 = await mensagem(recepA, ag);
    expect(m1.token).toMatch(/^[0-9a-f]{64}$/);
    expect(m1.telefone).toBe("11955554444");
    expect((await mensagem(donoA, ag)).token).toBe(m1.token);
    await comoServidor();
    const v = (await db.query("select public.link_meu_horario($1) as r", [m1.token])).rows[0].r;
    expect(v).toMatchObject({ situacao: "ok", estado: "agendado", pode_alterar: true });
    await db.query("select public.link_cancelar($1, 'ap')", [m1.token]);
    await comoAdmin();
    expect((await db.query("select situacao from public.agendamentos where id = $1", [ag])).rows[0].situacao).toBe("cancelado");
  });

  it("horário desmarcado ou que já passou: mensagem sem link", async () => {
    const ag = await agendarInterno(as("12:00"));
    await comoAdmin();
    await db.query("update public.agendamentos set situacao = 'cancelado', motivo_cancelamento = 'outro', cancelado_em = now() where id = $1", [ag]);
    expect((await mensagem(donoA, ag)).token).toBeNull();
    const passado = await agendarInterno(as("12:00", -2));
    expect((await mensagem(donoA, passado)).token).toBeNull();
  });

  it("a equipe remarcou na agenda: a validade do link acompanha o novo horário", async () => {
    const ag = await agendarInterno(as("13:00"));
    await mensagem(donoA, ag);
    await comoAdmin();
    await db.query("update public.agendamento_itens set inicio = $2::timestamptz, fim = $2::timestamptz + interval '30 minutes' where agendamento_id = $1", [ag, as("13:00", 6)]);
    await mensagem(donoA, ag);
    await comoAdmin();
    const ok = (await db.query("select link_valido_ate = $2::timestamptz + interval '30 minutes' + interval '1 day' as ok from public.agendamentos where id = $1", [ag, as("13:00", 6)])).rows[0].ok;
    expect(ok).toBe(true);
  });

  it("a cliente remarcou pelo link: a mensagem do horário novo usa o mesmo link", async () => {
    const r = await agendarOnline(as("14:00"));
    await comoServidor();
    const n = (await db.query("select public.link_remarcar($1, $2, $3, 'ap') as r", [r.token, ana, as("15:00")])).rows[0].r;
    expect((await mensagem(donoA, n.agendamento_id)).token).toBe(r.token);
    expect((await mensagem(donoA, r.agendamento_id)).token).toBeNull(); // o antigo foi desmarcado
  });

  it("só dono e recepção: profissional, outro salão e visitante não", async () => {
    const ag = await agendarInterno(as("16:00"));
    for (const quem of [profA, donoB, null]) {
      await como(quem);
      await deveFalhar("select public.mensagem_do_agendamento($1)", [ag]);
    }
  });

  it("isolamento: ninguém lê a tabela dos códigos direto (nem o dono)", async () => {
    for (const quem of [donoA, recepA, null]) {
      await como(quem);
      await deveFalhar("select token from public.links_pessoais");
    }
    // E a tabela de agendamentos só tem o resumo, nunca o código.
    const ag = await agendarInterno(as("17:00"));
    const m = await mensagem(donoA, ag);
    await como(donoA);
    const linha = (await db.query("select to_jsonb(a)::text t from public.agendamentos a where id = $1", [ag])).rows[0].t;
    expect(linha).not.toContain(m.token);
  });
});
