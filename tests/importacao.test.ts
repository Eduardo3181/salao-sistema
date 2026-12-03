import { describe, expect, it } from "vitest";
import {
  converterData,
  converterDuracao,
  converterPreco,
  encontrarColunas,
  lerCsv,
  lerPlanilha,
  normalizarCabecalho,
} from "@/lib/importacao";

const hoje = "2026-11-17";

describe("Cabeçalhos", () => {
  it("entende cabeçalhos com acento, espaço e maiúscula", () => {
    expect(normalizarCabecalho("Data de Nascimento")).toBe("datadenascimento");
    expect(normalizarCabecalho(" Observações ")).toBe("observacoes");
  });

  it("acha as colunas de clientes por sinônimos comuns", () => {
    expect(encontrarColunas(["Cliente", "Celular", "Aniversário", "Obs"], "clientes")).toEqual({
      nome: 0,
      telefone: 1,
      nascimento: 2,
      observacoes: 3,
    });
  });

  it("em serviços prefere a coluna 'Serviço' à coluna 'Nome'", () => {
    expect(encontrarColunas(["Nome", "Serviço", "Grupo", "Tempo", "Valor"], "servicos")).toMatchObject({ nome: 1, categoria: 2 });
  });
});

describe("Conversões", () => {
  it.each([
    [new Date(Date.UTC(1990, 4, 10)), "1990-05-10"],
    ["10/05/1990", "1990-05-10"],
    ["1/5/1990", "1990-05-01"],
    ["1990-05-10", "1990-05-10"],
    [32998, "1990-05-05"], // número de série do Excel
    ["", ""],
    [null, ""],
  ])("data %j vira %j", (c, esperado) => {
    expect(converterData(c as never, hoje)).toBe(esperado);
  });

  it.each(["31/02/1990", "10/05/90", "amanhã", "2030-01-01"])("recusa a data %j", (c) => {
    expect(converterData(c, hoje)).toBeNull();
  });

  it.each([
    [80, 8000],
    [80.5, 8050],
    [19.99, 1999],
    ["R$ 80,50", 8050],
    ["1.234,56", 123456],
  ])("preço %j vira %i centavos", (c, esperado) => {
    expect(converterPreco(c)).toBe(esperado);
  });

  it("recusa preço negativo ou texto", () => {
    expect(converterPreco(-1)).toBeNull();
    expect(converterPreco("grátis")).toBeNull();
  });

  it.each([
    [45, 45],
    ["45", 45],
    ["45min", 45],
    ["1h30", 90],
    ["1h", 60],
    ["01:30", 90],
    [0.0625, 90], // 1h30 como fração de dia no Excel
  ])("duração %j vira %i minutos", (c, esperado) => {
    expect(converterDuracao(c)).toBe(esperado);
  });

  it("recusa duração absurda", () => {
    expect(converterDuracao(0)).toBeNull();
    expect(converterDuracao("13h")).toBeNull();
    expect(converterDuracao("rápido")).toBeNull();
  });
});

describe("Planilha de clientes", () => {
  it("separa linhas certas, com erro, repetidas e em branco", () => {
    const r = lerPlanilha(
      [
        ["Nome", "Celular", "Nascimento"],
        ["Ana Teste", 11987654321, "10/05/1990"], // telefone salvo como número
        ["Bia Teste", "(11) 3333-4444", ""],
        ["", "", ""], // em branco: ignorada
        ["Carla Teste", "98765", ""], // sem DDD
        ["Ana Repetida", "11 98765-4321", ""], // mesmo telefone da linha 2
        ["Dani Teste", "", "31/02/1990"], // data inexistente
        ["Eva Teste", null, null],
      ],
      "clientes",
      hoje,
    );
    expect(r.faltando).toEqual([]);
    expect(r.validas.map((v) => [v.linha, v.nome, v.telefone, v.nascimento])).toEqual([
      [2, "Ana Teste", "11987654321", "1990-05-10"],
      [3, "Bia Teste", "1133334444", null],
      [8, "Eva Teste", null, null],
    ]);
    expect(r.erros).toEqual([
      { linha: 5, motivo: "telefone inválido (use DDD + número)" },
      { linha: 6, motivo: "repetida na planilha (igual à linha 2)" },
      { linha: 7, motivo: "data de nascimento inválida" },
    ]);
  });

  it("avisa quando não encontra a coluna de nome", () => {
    const r = lerPlanilha([["Telefone"], ["11987654321"]], "clientes", hoje);
    expect(r.faltando).toEqual(["nome"]);
    expect(r.validas).toEqual([]);
  });
});

describe("Planilha de serviços", () => {
  it("lê serviços com categoria, duração e preço em formatos variados", () => {
    const r = lerPlanilha(
      [
        ["Serviço", "Categoria", "Duração", "Preço"],
        ["Corte feminino", "Cabelo", "45min", "R$ 80,00"],
        ["Escova", "Cabelo", 40, 55],
        ["Mão", "Unhas", "30", "25,5"],
        ["Escova", "Cabelo", 40, 55], // repetido
        ["Pé", "", "30", "30"], // sem categoria: vai para a categoria padrão
      ],
      "servicos",
      hoje,
    );
    expect(r.validas.map((v) => [v.nome, v.categoria, v.duracao_min, v.preco_centavos])).toEqual([
      ["Corte feminino", "Cabelo", 45, 8000],
      ["Escova", "Cabelo", 40, 5500],
      ["Mão", "Unhas", 30, 2550],
      ["Pé", "Geral", 30, 3000],
    ]);
    expect(r.erros.map((e) => e.linha)).toEqual([5]);
  });

  it("exige nome, duração e preço (categoria é opcional)", () => {
    const r = lerPlanilha([["Serviço", "Preço"]], "servicos", hoje);
    expect(r.faltando).toEqual(["duracao"]);
  });
});

describe("Arquivo CSV", () => {
  it("lê CSV do Excel brasileiro (ponto e vírgula, aspas, acentos)", () => {
    const csv = '﻿Nome;Telefone;Observações\r\n"Silva; Ana";11987654321;"Diz ""oi"""\r\nBia;;\r\n';
    expect(lerCsv(csv)).toEqual([
      ["Nome", "Telefone", "Observações"],
      ["Silva; Ana", "11987654321", 'Diz "oi"'],
      ["Bia", "", ""],
    ]);
  });

  it("lê CSV separado por vírgula", () => {
    expect(lerCsv("Nome,Telefone\nAna,11987654321")).toEqual([
      ["Nome", "Telefone"],
      ["Ana", "11987654321"],
    ]);
  });
});

describe("Planilhas de outros sistemas", () => {
  const hoje = "2026-12-02";

  it("acha a linha dos títulos mesmo com um título antes (ex.: \"Clientes\" na linha 1)", () => {
    const r = lerPlanilha(
      [
        ["Clientes", null, null],
        ["Nome", "Celular", "Data de aniversário"],
        ["Maria Fictícia", "(11) 98765-4321", "10/05/1990"],
        ["Joana Fictícia", "", ""],
      ],
      "clientes",
      hoje,
    );
    expect(r.faltando).toEqual([]);
    expect(r.linhaTitulos).toBe(1);
    expect(r.validas.map((v) => [v.linha, v.nome, v.telefone, v.nascimento])).toEqual([
      [3, "Maria Fictícia", "11987654321", "1990-05-10"],
      [4, "Joana Fictícia", null, null],
    ]);
  });

  it("aceita títulos parecidos (\"Nome do(a) cliente\", \"Celular/WhatsApp\", \"Obs. internas\")", () => {
    const r = lerPlanilha(
      [
        ["Código", "Nome do(a) cliente", "Celular/WhatsApp", "Dt. Nascimento", "Obs. internas"],
        [1, "Maria Fictícia", "11987654321", "", "Gosta de café"],
      ],
      "clientes",
      hoje,
    );
    expect(r.colunas).toEqual({ nome: "Nome do(a) cliente", telefone: "Celular/WhatsApp", nascimento: "Dt. Nascimento", observacoes: "Obs. internas" });
    expect(r.validas[0]).toMatchObject({ nome: "Maria Fictícia", telefone: "11987654321", observacoes: "Gosta de café" });
  });

  it("\"Telefone do cliente\" não é confundido com o nome", () => {
    const r = lerPlanilha([["Telefone do cliente", "Cliente"], ["11987654321", "Maria Fictícia"]], "clientes", hoje);
    expect(r.colunas).toEqual({ telefone: "Telefone do cliente", nome: "Cliente" });
  });

  it("quando não reconhece, a pessoa escolhe as colunas na tela", () => {
    const linhas = [
      ["Relatório", null],
      ["Pessoa", "Número"],
      ["Maria Fictícia", "11987654321"],
    ];
    const automatico = lerPlanilha(linhas, "clientes", hoje);
    expect(automatico.faltando).toEqual(["nome"]);
    expect(automatico.validas).toEqual([]);

    const escolhido = lerPlanilha(linhas, "clientes", hoje, { linhaTitulos: 1, colunas: { nome: 0, telefone: 1 } });
    expect(escolhido.faltando).toEqual([]);
    expect(escolhido.validas).toEqual([{ linha: 3, nome: "Maria Fictícia", telefone: "11987654321", nascimento: null, observacoes: null }]);
  });

  it("serviços com título antes e nomes diferentes", () => {
    const r = lerPlanilha(
      [
        ["Tabela de serviços"],
        ["Procedimento", "Grupo", "Tempo (min)", "Valor (R$)"],
        ["Corte feminino", "Cabelo", 45, "80,00"],
      ],
      "servicos",
      hoje,
    );
    expect(r.faltando).toEqual([]);
    expect(r.validas).toEqual([{ linha: 3, nome: "Corte feminino", categoria: "Cabelo", duracao_min: 45, preco_centavos: 8000 }]);
  });
});

describe("Serviços sem coluna de categoria", () => {
  const linhas = [
    ["Serviços", null, null, null],
    ["Nome", "Preço", "Duração", "Comissão padrão"],
    ["Corte Feminino", 150, 30, "-"],
    ["Reflexo", 530, 60, "-"],
  ];

  it("entram na categoria padrão \"Geral\"", () => {
    const r = lerPlanilha(linhas, "servicos", "2026-12-02");
    expect(r.faltando).toEqual([]);
    expect(r.linhaTitulos).toBe(1);
    expect(r.validas).toEqual([
      { linha: 3, nome: "Corte Feminino", categoria: "Geral", duracao_min: 30, preco_centavos: 15000 },
      { linha: 4, nome: "Reflexo", categoria: "Geral", duracao_min: 60, preco_centavos: 53000 },
    ]);
  });

  it("ou na categoria escolhida na tela", () => {
    const r = lerPlanilha(linhas, "servicos", "2026-12-02", { linhaTitulos: 1, colunas: { nome: 0, preco: 1, duracao: 2 }, categoriaPadrao: "Cabelo" });
    expect(r.validas.map((v) => v.categoria)).toEqual(["Cabelo", "Cabelo"]);
  });
});
