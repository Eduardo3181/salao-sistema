/**
 * Regras da tela única de marcação (módulo puro, testado em tests/marcacao.test.ts).
 * Cada linha é um serviço com profissional, início e duração. A partir da 2ª linha, a pessoa escolhe
 * se o serviço é logo depois do anterior, ao mesmo tempo que o anterior ou num horário livre.
 */

export type ModoHorario = "depois" | "junto" | "livre";

export type LinhaMarcacao = {
  chave: string; // identifica a linha na tela (pode haver o mesmo serviço duas vezes)
  servicoId: string;
  profissionalId: string;
  modo: ModoHorario; // ignorado na 1ª linha
  inicio: number; // minutos desde 00:00
  duracao: number; // minutos
};

export const NOME_MODO: Record<ModoHorario, string> = {
  depois: "Logo depois",
  junto: "Ao mesmo tempo",
  livre: "Outro horário",
};

/** Recalcula o início de cada linha a partir da anterior, conforme o modo escolhido. */
export function aplicarModos(linhas: LinhaMarcacao[]): LinhaMarcacao[] {
  const saida: LinhaMarcacao[] = [];
  for (const [i, l] of linhas.entries()) {
    if (i === 0 || l.modo === "livre") {
      saida.push(l);
      continue;
    }
    const anterior = saida[i - 1];
    const inicio = l.modo === "junto" ? anterior.inicio : anterior.inicio + anterior.duracao;
    saida.push({ ...l, inicio });
  }
  return saida;
}

/**
 * Linha nova: por padrão, logo depois da última e com o mesmo profissional.
 * Se a pessoa trocar o profissional para outro, o modo vira "ao mesmo tempo" (ex.: cabeleireira e manicure juntas).
 */
export function novaLinha(linhas: LinhaMarcacao[], servicoId: string, duracao: number, profissionalPadrao: string, chave: string): LinhaMarcacao {
  const ultima = linhas.at(-1);
  return {
    chave,
    servicoId,
    profissionalId: ultima?.profissionalId ?? profissionalPadrao,
    modo: "depois",
    inicio: ultima ? ultima.inicio + ultima.duracao : 0,
    duracao,
  };
}

/** Ao trocar o profissional de uma linha "logo depois" para outra pessoa, sugere "ao mesmo tempo". */
export function modoAoTrocarProfissional(linhas: LinhaMarcacao[], i: number, novoProfissional: string): ModoHorario {
  const l = linhas[i];
  if (i === 0 || l.modo !== "depois") return l.modo;
  return linhas[i - 1].profissionalId !== novoProfissional ? "junto" : "depois";
}

/** Fim do atendimento inteiro (o maior fim entre as linhas). */
export function fimGeral(linhas: LinhaMarcacao[]): number {
  return linhas.reduce((fim, l) => Math.max(fim, l.inicio + l.duracao), 0);
}
