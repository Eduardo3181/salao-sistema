/**
 * Agendamento online, item 2 (docs/agendamento-online.md, seção 13): cálculo dos horários livres.
 * Testes da seção 11 deste item: 2, 3, 4, 5, 6 e 10.
 * Mais: só oferece horário em que TODOS os serviços cabem (pedido da dona, 11/12/2026), assistente
 * nunca aparece, antecedência, janela, bloqueio, horário próprio, duração própria e serviço inativo.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novaConexao } from "./apoio/banco";

const { db, como, comoAdmin, criarUsuario, criarSalao } = novaConexao();

const QUARTA = "2027-03-10";
const AGORA = "2027-03-01T08:00:00-03:00";
let dono = "", salao = "", cliente = "";
let ana = "", bia = "", carla = "", duda = "", eva = "";
let corte = "", escova = "", coloracao = "", inativo = "";

const hora = (hhmm: string, dia = QUARTA) => `${dia}T${hhmm}:00-03:00`;

/** Horários livres em "HH:MM" (Brasília), de uma profissional ou de todas. */
async function livres(servicos: string[], prof: string | null = null, dia = QUARTA, agora = AGORA) {
  const { rows } = await db.query(
    `select profissional_id as prof, to_char(inicio at time zone 'America/Sao_Paulo', 'HH24:MI') as h
     from privado.horarios_livres($1, $2::uuid[], $3::date, $4, $5::timestamptz)`,
    [salao, servicos, dia, prof, agora],
  );
  return rows as { prof: string; h: string }[];
}
const horas = async (...a: Parameters<typeof livres>) => (await livres(...a)).map((r) => r.h);
const profs = async (...a: Parameters<typeof livres>) => [...new Set((await livres(...a)).map((r) => r.prof))].sort();

async function marcarInterno(prof: string, servico: string, de: string, ate: string, dia = QUARTA) {
  const ag = (await db.query("insert into public.agendamentos (salao_id, cliente_id) values ($1, $2) returning id", [salao, cliente])).rows[0].id;
  await db.query(
    "insert into public.agendamento_itens (salao_id, agendamento_id, servico_id, profissional_id, inicio, fim, preco_centavos) values ($1, $2, $3, $4, $5, $6, 0)",
    [salao, ag, servico, prof, hora(de, dia), hora(ate, dia)],
  );
  return ag as string;
}

beforeAll(async () => {
  await db.connect();
  await db.query("begin");
  dono = await criarUsuario();
  salao = await criarSalao(dono, "Salão Horários");
  await comoAdmin();
  const novaProf = async (nome: string, tipo = "profissional", link = true) =>
    (await db.query("insert into public.profissionais (salao_id, nome, tipo, mostrar_no_link) values ($1, $2, $3, $4) returning id", [salao, nome, tipo, link])).rows[0]
      .id as string;
  ana = await novaProf("Ana Teste");
  bia = await novaProf("Bia Teste");
  carla = await novaProf("Carla Assistente", "assistente");
  duda = await novaProf("Duda Escondida", "profissional", false);
  eva = await novaProf("Eva Quinta");
  cliente = (await db.query("insert into public.clientes (salao_id, nome) values ($1, 'Cliente Fictícia') returning id", [salao])).rows[0].id;
  const cat = (await db.query("insert into public.categorias_servico (salao_id, nome) values ($1, 'Cabelo') returning id", [salao])).rows[0].id;
  const novoServ = async (nome: string, dur: number, apos = 0, espera = 0, ativo = true) =>
    (
      await db.query(
        `insert into public.servicos (salao_id, categoria_id, nome, duracao_min, preco_centavos, espera_apos_min, duracao_espera_min, ativo)
         values ($1, $2, $3, $4, 5000, $5, $6, $7) returning id`,
        [salao, cat, nome, dur, apos, espera, ativo],
      )
    ).rows[0].id as string;
  corte = await novoServ("Corte", 30);
  escova = await novoServ("Escova", 60);
  // Coloração: aplicação 30 min, pausa 35 min, finalização 55 min (exemplo da dona)
  coloracao = await novoServ("Coloração", 120, 30, 35);
  inativo = await novoServ("Serviço Antigo", 30, 0, 0, false);

  const faz = (prof: string, serv: string, dur: number | null = null) =>
    db.query("insert into public.profissional_servicos (salao_id, profissional_id, servico_id, duracao_min) values ($1, $2, $3, $4)", [salao, prof, serv, dur]);
  // Começa do zero (o sistema marca tudo sozinho) para o teste escolher quem faz o quê.
  await db.query("delete from public.profissional_servicos where salao_id = $1", [salao]);
  for (const s of [corte, escova, coloracao, inativo]) await faz(ana, s);
  await faz(bia, corte);
  for (const s of [corte, escova, coloracao]) await faz(carla, s);
  await faz(duda, corte);
  await faz(eva, corte);

  // Salão: quarta 09:00–18:00 com almoço 12:00–13:00; domingo 09:00–12:00 (para o teste do fuso).
  await db.query(
    "insert into public.horarios_funcionamento (salao_id, dia_semana, abre, fecha, almoco_inicio, almoco_fim) values ($1, 3, '09:00', '18:00', '12:00', '13:00'), ($1, 0, '09:00', '12:00', null, null)",
    [salao],
  );
  // Eva tem horário próprio só na quinta: na quarta está de folga.
  await db.query("insert into public.horarios_funcionamento (salao_id, profissional_id, dia_semana, abre, fecha) values ($1, $2, 4, '09:00', '18:00')", [salao, eva]);
});

afterAll(async () => {
  await db.query("rollback");
  await db.end();
});

describe("Horários livres do agendamento online", () => {
  it("dia livre: grade de 30 em 30 desde a abertura, pulando o almoço", async () => {
    const h = await horas([corte], ana);
    expect(h.slice(0, 7)).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "13:00"]);
    expect(h.at(-1)).toBe("17:30");
  });

  it("teste 2: profissional que não faz algum serviço do carrinho não aparece; assistente nunca aparece", async () => {
    expect(await profs([corte])).toEqual([ana, bia].sort());
    expect(await profs([corte, escova])).toEqual([ana]);
    expect(await profs([corte], carla)).toEqual([]);
  });

  it("teste 3: horário que cruza o almoço não é oferecido", async () => {
    const h = await horas([escova], ana);
    expect(h).toContain("11:00");
    expect(h).not.toContain("11:30");
    expect(h).not.toContain("12:00");
    expect(h).toContain("13:00");
  });

  it("só oferece horário em que TODOS os serviços cabem, um depois do outro", async () => {
    // Corte + escova = 90 min
    const h = await horas([corte, escova], ana);
    expect(h).toContain("10:30"); // 10:30–12:00
    expect(h).not.toContain("11:00"); // terminaria 12:30, no almoço
    expect(h.at(-1)).toBe("16:30"); // 16:30–18:00
  });

  it("teste 4: serviço de 60 minutos num buraco de 30 não é oferecido", async () => {
    await comoAdmin();
    await db.query("savepoint t4");
    await marcarInterno(ana, corte, "15:00", "15:30");
    await marcarInterno(ana, escova, "16:00", "17:00");
    expect(await horas([escova], ana)).not.toContain("15:30");
    expect(await horas([corte], ana)).toContain("15:30");
    expect(await horas([corte], ana)).not.toContain("15:00");
    await db.query("rollback to savepoint t4");
  });

  it("teste 5: durante a pausa de outra cliente, a profissional aparece livre", async () => {
    await comoAdmin();
    await db.query("savepoint t5");
    await marcarInterno(ana, coloracao, "09:00", "11:00"); // pausa 09:30–10:05, preenchida sozinha
    const item = (await db.query("select to_char(espera_inicio at time zone 'America/Sao_Paulo','HH24:MI') i, to_char(espera_fim at time zone 'America/Sao_Paulo','HH24:MI') f from public.agendamento_itens where servico_id = $1", [coloracao])).rows[0];
    expect(item).toEqual({ i: "09:30", f: "10:05" });
    const h = await horas([corte], ana);
    expect(h).toContain("09:30"); // 09:30–10:00 cabe na pausa
    expect(h).not.toContain("09:00");
    expect(h).not.toContain("10:00"); // 10:00–10:30 passa do fim da pausa
    expect(h).toContain("11:00");
    await db.query("rollback to savepoint t5");
  });

  it("a coloração pedida online também deixa a pausa livre para outro serviço caber", async () => {
    // Coloração às 09:00 + nada mais: ocupa 09:00–09:30 e 10:05–11:00. Com um bloqueio 09:35–10:00, ainda cabe.
    await comoAdmin();
    await db.query("savepoint tp");
    await db.query("insert into public.bloqueios (salao_id, profissional_id, inicio, fim) values ($1, $2, $3, $4)", [salao, ana, hora("09:35"), hora("10:00")]);
    expect(await horas([coloracao], ana)).toContain("09:00");
    await db.query("rollback to savepoint tp");
  });

  it("teste 6: fuso de Brasília, inclusive em dia de horário de verão", async () => {
    const quarta = await db.query("select inicio from privado.horarios_livres($1, $2::uuid[], $3::date, $4, $5::timestamptz) limit 1", [salao, [corte], QUARTA, ana, AGORA]);
    expect(new Date(quarta.rows[0].inicio).toISOString()).toBe("2027-03-10T12:00:00.000Z"); // 09:00 em Brasília (UTC−3)
    // 04/11/2018: primeiro dia do último horário de verão (UTC−2). 09:00 em Brasília = 11:00 UTC.
    const verao = await db.query("select inicio from privado.horarios_livres($1, $2::uuid[], $3::date, $4, $5::timestamptz) limit 1", [
      salao,
      [corte],
      "2018-11-04",
      ana,
      "2018-11-01T08:00:00-03:00",
    ]);
    expect(new Date(verao.rows[0].inicio).toISOString()).toBe("2018-11-04T11:00:00.000Z");
    expect(await horas([corte], ana, "2018-11-04", "2018-11-01T08:00:00-03:00")).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"]);
  });

  it("teste 10: profissional com 'mostrar no link' desligado não aparece, mas continua na agenda interna", async () => {
    expect(await profs([corte], duda)).toEqual([]);
    expect(await profs([corte])).not.toContain(duda);
    await comoAdmin();
    await db.query("savepoint t10");
    await marcarInterno(duda, corte, "10:00", "10:30"); // a equipe marca normalmente
    await como(dono);
    const nomes = (await db.query("select nome from public.profissionais where id = $1", [duda])).rows;
    expect(nomes).toEqual([{ nome: "Duda Escondida" }]);
    await comoAdmin();
    await db.query("rollback to savepoint t10");
  });

  it("antecedência mínima e janela máxima do salão", async () => {
    // Agora = 08:30 do mesmo dia, antecedência padrão de 2 h: primeiro horário 10:30.
    expect((await horas([corte], ana, QUARTA, "2027-03-10T08:30:00-03:00"))[0]).toBe("10:30");
    await comoAdmin();
    await db.query("savepoint ta");
    await db.query("insert into public.configuracao_online (salao_id, slug, antecedencia_min_h, janela_max_dias, passo_grade_min) values ($1, 'salao-horarios-teste', 0, 5, 60)", [salao]);
    expect((await horas([corte], ana, QUARTA, "2027-03-10T08:30:00-03:00"))[0]).toBe("09:00");
    expect(await horas([corte], ana, QUARTA, "2027-03-10T08:30:00-03:00")).not.toContain("09:30"); // grade de 1 hora
    expect(await horas([corte], ana, QUARTA, "2027-03-01T08:00:00-03:00")).toEqual([]); // além de 5 dias
    await db.query("rollback to savepoint ta");
    expect(await horas([corte], ana, "2027-02-24")).toEqual([]); // dia que já passou
  });

  it("horário próprio da profissional vale no lugar do horário do salão", async () => {
    expect(await profs([corte], eva)).toEqual([]); // quarta: folga dela
    expect(await profs([corte], eva, "2027-03-11")).toEqual([eva]); // quinta
  });

  it("duração própria da profissional vale no cálculo", async () => {
    await comoAdmin();
    await db.query("savepoint td");
    await db.query("update public.profissional_servicos set duracao_min = 60 where profissional_id = $1 and servico_id = $2", [bia, corte]);
    await marcarInterno(bia, corte, "09:30", "10:00");
    const h = await horas([corte], bia);
    expect(h).not.toContain("09:00"); // 09:00–10:00 bate no atendimento das 09:30
    expect(h).toContain("10:00");
    await db.query("rollback to savepoint td");
  });

  it("bloqueio do salão inteiro, serviço inativo e carrinho vazio", async () => {
    await comoAdmin();
    await db.query("savepoint tb");
    await db.query("insert into public.bloqueios (salao_id, inicio, fim) values ($1, $2, $3)", [salao, hora("17:00"), hora("18:00")]);
    expect((await horas([corte], ana)).at(-1)).toBe("16:30");
    await db.query("rollback to savepoint tb");
    expect(await horas([inativo], ana)).toEqual([]);
    expect(await horas([], ana)).toEqual([]);
  });

  it("agendamento cancelado libera o horário", async () => {
    await comoAdmin();
    await db.query("savepoint tc");
    const ag = await marcarInterno(ana, corte, "09:00", "09:30");
    expect(await horas([corte], ana)).not.toContain("09:00");
    await db.query("update public.agendamentos set situacao = 'cancelado', cancelado_em = now() where id = $1", [ag]);
    expect(await horas([corte], ana)).toContain("09:00");
    await db.query("rollback to savepoint tc");
  });

  it("ninguém de fora chama o cálculo direto (só a página pública, pelo servidor)", async () => {
    await como(null);
    await db.query("savepoint tf");
    await expect(db.query("select * from privado.horarios_livres($1, $2::uuid[], $3::date)", [salao, [corte], QUARTA])).rejects.toThrow();
    await db.query("rollback to savepoint tf");
    await comoAdmin();
  });
});
