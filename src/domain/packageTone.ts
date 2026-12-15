/**
 * Estado visual do pacote no Início. Uma só regra para o cartão, para que a cor e os textos contem sempre a mesma história:
 *  - closed: encerrado (a validade passou) ou esgotado (já não há dados) → vermelho
 *  - fresh:  totalmente intacto, ainda sem consumo → verde
 *  - low:    resta pouco (≤ 15 %) → âmbar
 *  - inuse:  em uso normal → azul
 */
export type PackageTone = 'closed' | 'fresh' | 'low' | 'inuse';

export type ToneInput = { status: string; usedGb: number; freeGb: number; boughtGb: number; expiresAt: number | null };

/** Menos de 1 % do pacote (ou 5 MB) conta como intacto: ruído de medição não o torna «em uso». */
export const FRESH_EPS_GB = 0.005;
export const LOW_RATIO = 0.15;

export function packageTone(r: ToneInput, now: number): PackageTone {
  const expired = r.status === 'expired' || (r.expiresAt != null && now >= r.expiresAt);
  const depleted = r.boughtGb > 0 && r.freeGb <= FRESH_EPS_GB && r.usedGb >= r.boughtGb - FRESH_EPS_GB;
  if (expired || depleted) return 'closed';
  if (r.usedGb <= Math.max(FRESH_EPS_GB, r.boughtGb * 0.01)) return 'fresh';
  if (r.boughtGb > 0 && r.freeGb / r.boughtGb <= LOW_RATIO) return 'low';
  return 'inuse';
}

/** Porque está encerrado: validade passada ou dados esgotados. */
export function closedReason(r: ToneInput, now: number): 'expired' | 'depleted' {
  return r.status === 'expired' || (r.expiresAt != null && now >= r.expiresAt) ? 'expired' : 'depleted';
}

/** Operadora (SMS/USSD) vs telemóvel (medido): coincidem quando a diferença é < 8 %, como na conciliação do servidor. */
export type Agreement = { kind: 'no-measure' } | { kind: 'match'; diffGb: number } | { kind: 'gap'; diffGb: number; operatorHigher: boolean };

export function agreement(operatorGb: number, deviceGb: number | null): Agreement {
  if (deviceGb == null || deviceGb <= FRESH_EPS_GB) return { kind: 'no-measure' };
  const diff = operatorGb - deviceGb;
  const pct = operatorGb > 0.01 ? Math.abs(diff) / operatorGb : 0;
  return pct < 0.08 ? { kind: 'match', diffGb: Math.abs(diff) } : { kind: 'gap', diffGb: Math.abs(diff), operatorHigher: diff > 0 };
}
