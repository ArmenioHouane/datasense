/**
 * Catálogo remoto opcional (EXPO_PUBLIC_CATALOG_URL): JSON {version, operators, packages} igual ao de GET /v1/catalog.
 * Lógica pura (validação, escolha, junção) + um fetch com ETag; o armazenamento é injetado pelo chamador.
 * Qualquer falha devolve null — a app segue com cache/embutido, sem erros visíveis.
 */
import type { Catalog, DataPackage, Operator } from './types';

export const MAX_PACKAGES = 500;
export const MAX_BYTES = 1_000_000;
export const CHECK_INTERVAL_MS = 24 * 3600 * 1000;
const OPS = ['vodacom', 'movitel', 'tmcel'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 300;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): v is number => num(v) && v > 0;
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 50 && v.every((x) => typeof x === 'string' && x.length <= 300);
const nullOr = (v: unknown, f: (x: unknown) => boolean) => v === null || f(v);
const hour = (v: unknown) => num(v) && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 24;

function validOperator(o: unknown): o is Operator {
  return isObj(o) && OPS.includes(o.id as string) && str(o.name) && str(o.brandColor) && /^#[0-9a-f]{6}$/i.test(o.brandColor as string) && str(o.ussd) && typeof o.official === 'boolean' && typeof o.source === 'string' && strs(o.categories) && strs(o.smsSenders);
}

function validPackage(p: unknown): p is DataPackage {
  if (!isObj(p)) return false;
  const b = p.bonus;
  return (
    str(p.id) && OPS.includes(p.operator as string) && str(p.category) && str(p.name) &&
    pos(p.price) && pos(p.gb) && nullOr(p.mb, pos) && nullOr(p.days, pos) && nullOr(p.hours, pos) &&
    typeof p.unlimitedValidity === 'boolean' && (p.plan === 'prepaid' || p.plan === 'postpaid') &&
    nullOr(p.apps, (x) => strs(x) && (x as string[]).length > 0) &&
    nullOr(b, (x) => isObj(x) && pos(x.mb) && hour(x.fromHour) && hour(x.toHour) && typeof x.label === 'string') &&
    typeof p.activation === 'string' && strs(p.aliases) && typeof p.retired === 'boolean' && nullOr(p.volumeLabel, (x) => typeof x === 'string')
  );
}

/** Valida estritamente; devolve o catálogo (só com os campos conhecidos) ou null. */
export function validateCatalog(raw: unknown): Catalog | null {
  if (!isObj(raw) || !str(raw.version) || !Array.isArray(raw.operators) || !Array.isArray(raw.packages)) return null;
  if (raw.operators.length === 0 || raw.operators.length > OPS.length || raw.packages.length === 0 || raw.packages.length > MAX_PACKAGES) return null;
  if (!raw.operators.every(validOperator) || !raw.packages.every(validPackage)) return null;
  if (new Set(raw.operators.map((o) => o.id)).size !== raw.operators.length) return null;
  if (new Set(raw.packages.map((p) => p.id)).size !== raw.packages.length) return null;
  const ops = new Set(raw.operators.map((o) => o.id));
  if (!raw.packages.every((p) => ops.has(p.operator))) return null;
  return { version: raw.version, operators: raw.operators, packages: raw.packages };
}

/** O remoto só vale se não for mais antigo que o embutido (versões são datas AAAA-MM-DD, comparação lexical). */
export const isNewerOrEqual = (remote: string, base: string) => remote >= base;

/**
 * Junta o remoto ao embutido. Ids do embutido que o remoto já não lista ficam `retired` (registos antigos continuam legíveis).
 * `onlyKnown` (servidor remoto, que valida ids contra o seu próprio catálogo): ignora ids novos e só deixa mudar
 * preço/volume/validade/estado — nunca operadoras ou ids que o servidor não conhece.
 */
export function mergeCatalog(base: Catalog, remote: Catalog, onlyKnown: boolean): Catalog {
  const baseById = new Map(base.packages.map((p) => [p.id, p]));
  const rById = new Map(remote.packages.map((p) => [p.id, p]));
  const packages: DataPackage[] = [];
  for (const b of base.packages) {
    const r = rById.get(b.id);
    packages.push(r ? (onlyKnown ? { ...b, price: r.price, gb: r.gb, mb: r.mb, days: r.days, hours: r.hours, retired: r.retired } : r) : { ...b, retired: true });
  }
  if (!onlyKnown) for (const r of remote.packages) if (!baseById.has(r.id)) packages.push(r);
  return { version: remote.version, operators: onlyKnown ? base.operators : remote.operators, packages };
}

export type RemoteCache = { etag: string | null; checkedAt: number; catalog: Catalog };
export type RemoteDeps = {
  url: string | undefined;
  load: () => Promise<RemoteCache | null>;
  save: (c: RemoteCache) => Promise<unknown>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
};

/** Devolve o catálogo remoto válido (da cache ou da rede, no máximo 1x/dia) ou null. Nunca lança. */
export async function loadRemoteCatalog(d: RemoteDeps, opts: { force?: boolean } = {}): Promise<Catalog | null> {
  let cachedOk: RemoteCache | null = null;
  try {
    if (!d.url || !/^https:\/\/[^\s]+$/i.test(d.url)) return null;
    const now = (d.now ?? Date.now)();
    const cached = await d.load();
    cachedOk = cached && validateCatalog(cached.catalog) ? cached : null;
    if (cachedOk && !opts.force && now - cachedOk.checkedAt < CHECK_INTERVAL_MS && now >= cachedOk.checkedAt) return cachedOk.catalog;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), d.timeoutMs ?? 8000);
    try {
      const res = await (d.fetchImpl ?? ((i, init) => globalThis.fetch(i, init)))(d.url, {
        signal: ctrl.signal,
        headers: cachedOk?.etag ? { 'if-none-match': cachedOk.etag } : {},
      });
      if (res.status === 304 && cachedOk) {
        await d.save({ ...cachedOk, checkedAt: now });
        return cachedOk.catalog;
      }
      if (!res.ok) return cachedOk?.catalog ?? null;
      const text = await res.text();
      if (text.length > MAX_BYTES) return cachedOk?.catalog ?? null;
      const valid = validateCatalog(JSON.parse(text));
      if (!valid) return cachedOk?.catalog ?? null;
      await d.save({ etag: res.headers.get('etag'), checkedAt: now, catalog: valid });
      return valid;
    } finally {
      clearTimeout(t);
    }
  } catch {
    return cachedOk?.catalog ?? null;
  }
}
