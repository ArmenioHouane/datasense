/**
 * Limpa o texto de uma SMS antes de ele sair do ecrã (exportação de diagnóstico ou pedido de ajuda à IA).
 * Remove o que identifica pessoas — números de telemóvel, códigos, referências, e-mails e nomes
 * de saudação — e mantém o que serve para perceber o formato: pacote, volumes, preços, validades, datas.
 *
 * Os volumes em bytes (“536870912 bytes”) têm 9+ dígitos mas não são identificadores: ficam.
 */
const PHONE = /(?:\+?258[\s-]?)?\b8[2-7][\s-]?\d{3}[\s-]?\d{4}\b/g;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/g;
const LONG_DIGITS = /\b\d{9,}\b(?!\s?(?:bytes?|kb|mb|gb)\b)/gi;
const CODE = /\b(c[oó]digo|pin|otp|refer[eê]ncia|ref|id|transa[cç][aã]o|trans)\b(\s*[:#-]?\s*)[A-Za-z0-9]{4,}/gi;
// Sem a flag `i`: com `i`, \p{Lu} também aceitaria minúsculas e apagaria palavras comuns (“Olá a todos”).
const GREETING = /\b((?:[Cc]aro|[Cc]ara|[Oo]l[aá]|[Ee]xm[oa]\.?|[Ss]r\.?|[Ss]ra\.?|[Dd]ear|[Hh]ello|[Hh]i))\s+(?!cliente\b)\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)?/gu;

export const MAX_SANITIZED = 400;

export function sanitizeSms(body: string): string {
  return body
    .replace(EMAIL, '[email]')
    .replace(CODE, (_m, k: string, sep: string) => `${k}${sep}[código]`)
    .replace(PHONE, '[número]')
    .replace(LONG_DIGITS, '[id]')
    .replace(GREETING, (_m, g: string) => `${g} [nome]`)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SANITIZED);
}

/** Remetentes de pessoas (números de telemóvel) não se partilham; os das operadoras (“Vodacom”, “155”) sim. */
export function safeSender(sender: string | null | undefined): string | null {
  const s = (sender ?? '').trim();
  if (!s) return null;
  if (/^\+?(258)?8[2-7]\d{7}$/.test(s.replace(/[\s-]/g, ''))) return null;
  return s.slice(0, 30);
}
