const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

export const SMS_ASSIST_MAX_CHARS = 600;
export const SMS_ASSIST_DAILY = 20;

export const SMS_ASSIST_PROMPT = `Extrais dados de UMA SMS de uma operadora móvel de Moçambique (Vodacom, Movitel ou Tmcel) sobre pacotes de internet.
O texto já vem sem números de telefone, códigos nem nomes ([número], [código], [nome]). Ignora esses marcadores.
Responde APENAS com um objeto JSON, sem texto antes nem depois, com exatamente estes campos:
{"kind":"activation"|"balance"|"other","packageName":string|null,"volumeMb":number|null,"bonusMb":number|null,"priceMt":number|null,"validityDays":number|null,"validityHours":number|null,"remainingMb":number|null}
Regras:
- kind "activation": a SMS confirma que um pacote foi ativado/comprado/renovado. "balance": informa o saldo de dados que resta. "other": qualquer outra coisa (publicidade, voz, dinheiro, erro).
- Avisos de que um pacote EXPIROU, acabou, vai expirar ou esgotou NÃO são ativação nem saldo: kind "other". Só é "activation" se a SMS confirmar uma compra/ativação nova.
- Volumes em MB (1 GB = 1024 MB). priceMt em meticais. Validade em dias OU em horas (a outra a null).
- Se um dado não estiver no texto, usa null. Nunca inventes valores nem adivinhes.`;

/** Aceita só o objeto esperado; qualquer resposta fora do formato (ou com texto à volta) é recusada. */
export function parseSmsAssist(raw: string): Record<string, unknown> | null {
  const m = /\{[\s\S]*\}/.exec(raw);
  if (!m) return null;
  let o: unknown;
  try {
    o = JSON.parse(m[0]);
  } catch {
    return null;
  }
  if (!isObj(o)) return null;
  const n = (x: unknown, max: number) => (typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= max ? x : null);
  return {
    kind: o.kind === 'activation' || o.kind === 'balance' ? o.kind : 'other',
    packageName: typeof o.packageName === 'string' && o.packageName.trim() ? o.packageName.trim().slice(0, 60) : null,
    volumeMb: n(o.volumeMb, 2_000_000),
    bonusMb: n(o.bonusMb, 2_000_000),
    priceMt: n(o.priceMt, 100_000),
    validityDays: n(o.validityDays, 400),
    validityHours: n(o.validityHours, 9_600),
    remainingMb: n(o.remainingMb, 2_000_000),
  };
}
