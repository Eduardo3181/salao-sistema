import { describe, expect, it } from "vitest";
import { aplicarModos, fimGeral, modoAoTrocarProfissional, novaLinha, type LinhaMarcacao } from "@/lib/marcacao";

const linha = (chave: string, profissionalId: string, modo: LinhaMarcacao["modo"], inicio: number, duracao: number): LinhaMarcacao => ({
  chave,
  servicoId: `s-${chave}`,
  profissionalId,
  modo,
  inicio,
  duracao,
});

describe("Tela única de marcação: horários", () => {
  it("logo depois: um serviço começa quando o anterior termina", () => {
    const r = aplicarModos([linha("a", "ana", "depois", 600, 45), linha("b", "ana", "depois", 0, 30), linha("c", "ana", "depois", 0, 60)]);
    expect(r.map((l) => l.inicio)).toEqual([600, 645, 675]);
    expect(fimGeral(r)).toBe(735);
  });

  it("ao mesmo tempo: cabeleireira e manicure começam juntas", () => {
    const r = aplicarModos([linha("a", "cabeleireira", "depois", 600, 90), linha("b", "manicure", "junto", 0, 40)]);
    expect(r.map((l) => [l.profissionalId, l.inicio])).toEqual([
      ["cabeleireira", 600],
      ["manicure", 600],
    ]);
    expect(fimGeral(r)).toBe(690);
  });

  it("outro horário: a linha mantém o horário digitado", () => {
    const r = aplicarModos([linha("a", "ana", "depois", 600, 45), linha("b", "bia", "livre", 840, 30), linha("c", "bia", "depois", 0, 30)]);
    expect(r.map((l) => l.inicio)).toEqual([600, 840, 870]);
  });

  it("mudar a 1ª linha arrasta as que dependem dela", () => {
    const linhas = [linha("a", "ana", "depois", 600, 45), linha("b", "bia", "junto", 600, 30), linha("c", "bia", "depois", 630, 30)];
    const r = aplicarModos([{ ...linhas[0], inicio: 660 }, linhas[1], linhas[2]]);
    expect(r.map((l) => l.inicio)).toEqual([660, 660, 690]);
  });

  it("linha nova entra logo depois da última, com o mesmo profissional", () => {
    const n = novaLinha([linha("a", "ana", "depois", 600, 45)], "s2", 30, "padrao", "b");
    expect(n).toMatchObject({ profissionalId: "ana", modo: "depois", inicio: 645, duracao: 30 });
    expect(novaLinha([], "s1", 30, "padrao", "a")).toMatchObject({ profissionalId: "padrao", inicio: 0 });
  });

  it("trocar o profissional de uma linha \"logo depois\" sugere \"ao mesmo tempo\"", () => {
    const linhas = [linha("a", "cabeleireira", "depois", 600, 90), linha("b", "cabeleireira", "depois", 690, 40)];
    expect(modoAoTrocarProfissional(linhas, 1, "manicure")).toBe("junto");
    expect(modoAoTrocarProfissional(linhas, 1, "cabeleireira")).toBe("depois");
    expect(modoAoTrocarProfissional(linhas, 0, "manicure")).toBe("depois"); // 1ª linha não muda de modo
    expect(modoAoTrocarProfissional([linhas[0], { ...linhas[1], modo: "livre" }], 1, "manicure")).toBe("livre");
  });
});
