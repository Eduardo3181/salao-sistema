/**
 * Para onde mandar a pessoa depois de um link de e-mail ou do código de verificação.
 * Só aceita destinos da lista (nunca um endereço vindo de fora), para ninguém usar o link para levar a outro site.
 */
const DESTINOS_PERMITIDOS = ["/redefinir-senha"];

export function destinoSeguro(proximo: string | null | undefined): string {
  return proximo && DESTINOS_PERMITIDOS.includes(proximo) ? proximo : "/painel";
}
