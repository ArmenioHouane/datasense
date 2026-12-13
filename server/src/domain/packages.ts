import { PACKAGES, type DataPackage } from './catalog.ts';

export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export type RecordRow = {
  id: string;
  user_id: string;
  package_id: string;
  activated_at: number;
  used_gb: number;
  replaced_by: string | null;
  source: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  /** Preço e volume no momento do registo (NULL = registo antigo, usa o catálogo). */
  price_mzn?: number | null;
  gb_snap?: number | null;
};

export type RecordView = {
  id: string;
  packageId: string;
  activatedAt: number;
  usedGb: number;
  source: string;
  replacedBy: string | null;
  createdAt: number;
  updatedAt: number;
  // derivados
  expiresAt: number | null;
  status: 'active' | 'expired' | 'replaced' | 'scheduled';
  freeGb: number;
  lostGb: number;
  lostMzn: number;
  costPerUsedGb: number | null;
  /** Preço pago e volume comprado (instantâneo do registo). */
  priceMzn: number;
  boughtGb: number;
};

export function expiresAt(p: DataPackage, activatedAt: number): number | null {
  if (p.unlimitedValidity) return null;
  return activatedAt + (p.hours ? p.hours * HOUR : (p.days ?? 0) * DAY);
}

/** Pacote tal como era quando o utilizador o registou (preço e volume do instantâneo; resto do catálogo). */
export function specOf(r: Pick<RecordRow, 'package_id' | 'price_mzn' | 'gb_snap'>): DataPackage | undefined {
  const p = PACKAGES.get(r.package_id);
  if (!p) return undefined;
  return r.price_mzn == null && r.gb_snap == null ? p : { ...p, price: r.price_mzn ?? p.price, gb: r.gb_snap ?? p.gb };
}

export function view(r: RecordRow, now: number): RecordView {
  const p = specOf(r);
  if (!p) throw new Error(`pacote desconhecido ${r.package_id}`);
  const exp = expiresAt(p, r.activated_at);
  const used = Math.min(p.gb, Math.max(0, r.used_gb));
  const status: RecordView['status'] = r.replaced_by ? 'replaced' : r.activated_at > now ? 'scheduled' : exp == null || exp > now ? 'active' : 'expired';
  const lost = status === 'expired' ? Math.max(0, p.gb - used) : 0;
  return {
    id: r.id, packageId: r.package_id, activatedAt: r.activated_at, usedGb: round(used), source: r.source, replacedBy: r.replaced_by, createdAt: r.created_at, updatedAt: r.updated_at,
    expiresAt: exp, status,
    freeGb: status === 'active' ? round(p.gb - used) : 0,
    lostGb: round(lost),
    lostMzn: round((lost / p.gb) * p.price, 2),
    costPerUsedGb: used > 0.01 ? round(p.price / used, 2) : null,
    priceMzn: p.price,
    boughtGb: round(p.gb),
  };
}

export function round(n: number, d = 3): number {
  const k = 10 ** d;
  return Math.round(n * k) / k;
}

/** Validação da hora de ativação: não no futuro (tolerância de relógio 5 min) e no máximo 60 dias atrás. */
export function activationError(activatedAt: number, now: number): string | null {
  if (!Number.isFinite(activatedAt)) return 'Hora de ativação inválida';
  if (activatedAt > now + 5 * 60_000) return 'A hora de ativação não pode ser no futuro';
  if (activatedAt < now - 60 * DAY) return 'A hora de ativação não pode ter mais de 60 dias';
  return null;
}

export type Summary = { count: number; spent: number; boughtGb: number; usedGb: number; lostGb: number; lostMzn: number };

export function summarize(views: RecordView[]): Summary {
  const s: Summary = { count: 0, spent: 0, boughtGb: 0, usedGb: 0, lostGb: 0, lostMzn: 0 };
  for (const v of views) {
    s.count++;
    s.spent += v.priceMzn;
    s.boughtGb += v.boughtGb;
    s.usedGb += v.usedGb;
    s.lostGb += v.lostGb;
    s.lostMzn += v.lostMzn;
  }
  return { ...s, boughtGb: round(s.boughtGb), usedGb: round(s.usedGb), lostGb: round(s.lostGb), lostMzn: round(s.lostMzn, 2) };
}

/** Conciliação de um registo: comprado vs operadora vs dispositivo. */
export function reconcile(p: DataPackage, operatorUsedGb: number, deviceUsedGb: number | null) {
  const diffGb = deviceUsedGb == null ? null : operatorUsedGb - deviceUsedGb;
  const diffPct = diffGb == null || operatorUsedGb <= 0 ? null : (diffGb / operatorUsedGb) * 100;
  const unused = Math.max(0, p.gb - operatorUsedGb);
  return {
    boughtGb: round(p.gb),
    operatorUsedGb: round(operatorUsedGb),
    deviceUsedGb: deviceUsedGb == null ? null : round(deviceUsedGb),
    diffGb: diffGb == null ? null : round(diffGb),
    diffPct: diffPct == null ? null : round(diffPct, 1),
    normal: diffPct == null ? null : Math.abs(diffPct) < 8,
    costPerBoughtGb: round(p.price / p.gb, 2),
    costPerUsedGb: operatorUsedGb > 0.01 ? round(p.price / operatorUsedGb, 2) : null,
    unusedGb: round(unused),
    unusedMzn: round((unused / p.gb) * p.price, 2),
  };
}
