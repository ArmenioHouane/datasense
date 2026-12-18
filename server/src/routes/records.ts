import { randomUUID } from 'node:crypto';
import type { Router } from '../http/router.ts';
import type { DB } from '../db.ts';
import { tx } from '../db.ts';
import type { Config } from '../config.ts';
import { V } from '../http/validate.ts';
import { ApiError, badRequest, notFound } from '../http/errors.ts';
import { PACKAGES, appCountsFor, sellable } from '../domain/catalog.ts';
import { localParts } from '../domain/time.ts';
import { activationError, expiresAt, reconcile, round, specOf, summarize, view, type RecordRow, type RecordView } from '../domain/packages.ts';
import { monthly } from '../domain/insights.ts';
import { readSettings } from './settings.ts';
import { getUser } from './me.ts';

const GB = 1024 ** 3;

type Reading = { record_id: string; remaining_gb: number; source: string; at: number };

/**
 * Consumo efetivo de cada registo:
 * 1) a leitura de saldo mais recente da operadora (USSD/SMS/manual) é autoritativa;
 * 2) sem leitura, reparte o consumo medido no dispositivo pelos pacotes válidos em cada hora,
 *    gastando primeiro o pacote ativado há mais tempo (como fazem as operadoras).
 */
export function loadRows(db: DB, cfg: Config, userId: string): { rows: RecordRow[]; device: Map<string, number>; readings: Map<string, Reading> } {
  const rows = db.prepare('SELECT * FROM records WHERE user_id = ? AND deleted_at IS NULL ORDER BY activated_at').all(userId) as RecordRow[];
  // Registos anteriores ao instantâneo: fixa o preço/volume atuais do catálogo (uma só vez).
  for (const r of rows) {
    const cat = r.price_mzn == null || r.gb_snap == null ? PACKAGES.get(r.package_id) : undefined;
    if (cat) {
      r.price_mzn ??= cat.price;
      r.gb_snap ??= cat.gb;
      db.prepare('UPDATE records SET price_mzn = ?, gb_snap = ? WHERE id = ?').run(r.price_mzn, r.gb_snap, r.id);
    }
  }
  const readings = new Map<string, Reading>();
  for (const r of db.prepare('SELECT record_id, remaining_gb, source, at FROM readings WHERE user_id = ? ORDER BY at').all(userId) as Reading[]) readings.set(r.record_id, r);
  const device = new Map<string, number>();
  const after = new Map<string, number>();
  if (rows.length) {
    const now = cfg.now();
    const tz = readSettings(getUser(db, userId).settings).timeZone;
    const from = rows[0]!.activated_at - 3_600_000;
    const hours = db
      .prepare("SELECT hour, package_name, SUM(fg_bytes + bg_bytes) AS b FROM usage_hourly WHERE user_id = ? AND net = 'mobile' AND hour >= ? AND hour < ? GROUP BY hour, package_name ORDER BY hour")
      .all(userId, from, now) as { hour: number; package_name: string; b: number }[];
    device.clear();
    // Consumo medido depois de cada leitura (a leitura da operadora vale até ao momento em que foi feita).
    const since = new Map<string, number>();
    for (const [id, rd] of readings) since.set(id, rd.at);
    for (const [id, used] of attributeUsage(rows, hours, tz, since, after)) device.set(id, used);
  }
  const effective = rows.map((r) => {
    const rd = readings.get(r.id);
    const p = specOf(r)!;
    let used = rd ? Math.min(p.gb, Math.max(0, p.gb - rd.remaining_gb) + (after.get(r.id) ?? 0)) : (device.get(r.id) ?? r.used_gb);
    // Pacote expirado: o consumo é final. Grava-o em used_gb (sobrevive à purga das horas antigas) e nunca desce abaixo do gravado.
    const exp = expiresAt(p, r.activated_at);
    if (exp != null && exp <= cfg.now()) {
      if (used > r.used_gb + 0.0005) db.prepare('UPDATE records SET used_gb = ? WHERE id = ?').run(used, r.id);
      else used = Math.max(used, r.used_gb);
    }
    return { ...r, used_gb: used };
  });
  return { rows: effective, device, readings };
}

/**
 * Atribui o consumo medido (por app e por hora) aos pacotes válidos nessa hora:
 * - pacotes sociais (só WhatsApp, YouTube…) consomem apenas o tráfego dessas apps e são gastos primeiro;
 * - o bónus noturno do NetGiro (18h–6h, hora local) é gasto antes do volume principal;
 * - entre pacotes do mesmo tipo, gasta primeiro o ativado há mais tempo (como fazem as operadoras).
 * Devolve GB do volume principal usados por registo (o bónus não conta como saldo comprado).
 */
export function attributeUsage(
  rows: Pick<RecordRow, 'id' | 'package_id' | 'activated_at' | 'replaced_by' | 'price_mzn' | 'gb_snap'>[],
  hours: { hour: number; package_name: string; b: number }[],
  tz: string,
  /** id → instante a partir do qual contar em `after` (ex.: hora da última leitura de saldo). */
  since?: Map<string, number>,
  after?: Map<string, number>,
): Map<string, number> {
  const windows = rows
    .filter((r) => PACKAGES.has(r.package_id))
    .map((r) => {
      const p = specOf(r)!;
      return { id: r.id, p, start: r.activated_at, end: expiresAt(p, r.activated_at) ?? Infinity, cap: p.gb, used: 0, bonusCap: p.bonus ? p.bonus.mb / 1024 : 0, bonusUsed: 0, since: since?.get(r.id) ?? Infinity, after: 0 };
    })
    // Restritos (sociais) primeiro; depois por ordem de ativação.
    .sort((a, b) => Number(!!b.p.apps) - Number(!!a.p.apps) || a.start - b.start);
  for (const h of hours) {
    let left = h.b / GB;
    const mid = h.hour + 1_800_000;
    const localHour = localParts(mid, tz).hour;
    for (const w of windows) {
      if (left <= 0) break;
      if (mid < w.start || mid >= w.end || !appCountsFor(w.p, h.package_name)) continue;
      const b = w.p.bonus;
      if (b && w.bonusUsed < w.bonusCap && (localHour >= b.fromHour || localHour < b.toHour)) {
        const take = Math.min(left, w.bonusCap - w.bonusUsed);
        w.bonusUsed += take;
        left -= take;
      }
      if (left <= 0 || w.used >= w.cap) continue;
      const take = Math.min(left, w.cap - w.used);
      w.used += take;
      left -= take;
      if (h.hour >= w.since) w.after += take;
    }
  }
  if (after) for (const w of windows) after.set(w.id, w.after);
  return new Map(windows.map((w) => [w.id, w.used]));
}

export function loadViews(db: DB, cfg: Config, userId: string): RecordView[] {
  const now = cfg.now();
  return loadRows(db, cfg, userId).rows.map((r) => view(r, now));
}

function findOwned(db: DB, userId: string, id: string): RecordRow {
  const r = db.prepare('SELECT * FROM records WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(id, userId) as RecordRow | undefined;
  if (!r) throw notFound('Registo não encontrado');
  return r;
}

const STATUS = ['all', 'active', 'expired', 'loss'] as const;

/** ETag fraco e barato (cyrb53) — não usa node:crypto, que não existe no servidor embutido na app. */
export function etagOf(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `"${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}-${s.length.toString(16)}"`;
}

export function recordRoutes(r: Router, db: DB, cfg: Config) {
  r.add('GET', '/v1/records', (c) => {
    const filter = (c.query.get('status') ?? 'all') as (typeof STATUS)[number];
    if (!STATUS.includes(filter)) throw badRequest('Filtro inválido');
    const tz = readSettings(getUser(db, c.userId!).settings).timeZone;
    const all = loadViews(db, cfg, c.userId!);
    const match = (v: RecordView) => filter === 'all' || (filter === 'active' ? v.status === 'active' || v.status === 'scheduled' : filter === 'expired' ? v.status === 'expired' || v.status === 'replaced' : v.lostGb > 0.1);
    const shown = all.filter(match).sort((a, b) => b.activatedAt - a.activatedAt);
    const body = {
      records: shown,
      summary: summarize(shown),
      counts: Object.fromEntries(STATUS.map((s) => [s, all.filter((v) => s === 'all' || (s === 'active' ? v.status === 'active' || v.status === 'scheduled' : s === 'expired' ? v.status === 'expired' || v.status === 'replaced' : v.lostGb > 0.1)).length])),
      months: monthly(all, tz),
    };
    // Pedido condicional: o consumo muda sem mexer em updated_at, por isso o ETag é do corpo calculado (poupa a transferência e o reprocessamento no cliente).
    const etag = etagOf(JSON.stringify(body));
    if (c.req.headers['if-none-match'] === etag) return { status: 304, headers: { etag } };
    return { body, headers: { etag } };
  });

  r.add('GET', '/v1/records/:id', (c) => {
    findOwned(db, c.userId!, c.params.id!);
    return { body: { record: loadViews(db, cfg, c.userId!).find((v) => v.id === c.params.id)! } };
  });

  /** Conflito antes de registar (mostrado na folha “Confirmar registo”). */
  r.add('POST', '/v1/records/check', (c) => {
    const v = new V(c.body);
    const packageId = v.str('packageId', { max: 40 });
    const activatedAt = v.num('activatedAt');
    v.done();
    const p = PACKAGES.get(packageId!);
    if (!sellable(p)) throw badRequest(p ? 'Este pacote já não é vendido pela operadora' : 'Pacote desconhecido', { packageId: p ? 'Pacote retirado do catálogo' : 'Não existe no catálogo' });
    const err = activationError(activatedAt!, cfg.now());
    if (err) throw badRequest(err, { activatedAt: err });
    const conflict = loadViews(db, cfg, c.userId!).find((x) => x.status === 'active' && PACKAGES.get(x.packageId)!.operator === p.operator && (x.expiresAt == null || x.expiresAt > activatedAt!)) ?? null;
    return { body: { conflict, expiresAt: expiresAt(p, activatedAt!) } };
  });

  r.add('POST', '/v1/records', (c) => {
    const idem = String(c.req.headers['idempotency-key'] ?? '').slice(0, 80);
    if (idem) {
      const hit = db.prepare('SELECT record_id FROM idempotency WHERE user_id = ? AND key = ?').get(c.userId!, idem) as { record_id: string } | undefined;
      if (hit) {
        const existing = loadViews(db, cfg, c.userId!).find((v) => v.id === hit.record_id);
        if (existing) return { status: 200, body: { record: existing, replaced: [], idempotent: true } };
      }
    }
    const v = new V(c.body);
    const packageId = v.str('packageId', { max: 40 });
    const activatedAt = v.num('activatedAt');
    const mode = v.oneOf('mode', ['new', 'accumulate', 'replace'] as const, true) ?? 'accumulate';
    const source = v.oneOf('source', ['catalog', 'sms', 'share', 'renew', 'onboarding'] as const, true) ?? 'catalog';
    // Valor realmente cobrado (lido da SMS): quando presente substitui o preço do catálogo neste registo.
    const chargedMt = v.num('chargedMt', { optional: true, min: 0, max: 100_000 });
    v.done();
    const p = PACKAGES.get(packageId!);
    if (!sellable(p)) throw badRequest(p ? 'Este pacote já não é vendido pela operadora' : 'Pacote desconhecido', { packageId: p ? 'Pacote retirado do catálogo' : 'Não existe no catálogo' });
    const err = activationError(activatedAt!, cfg.now());
    if (err) throw badRequest(err, { activatedAt: err });
    const now = cfg.now();
    const id = randomUUID();
    const replaced = tx(db, () => {
      // Mesmo pacote com a mesma hora (±1 min) = duplicado
      const dup = db.prepare('SELECT id FROM records WHERE user_id = ? AND package_id = ? AND ABS(activated_at - ?) < 60000 AND deleted_at IS NULL').get(c.userId!, p.id, activatedAt!) as { id: string } | undefined;
      if (dup) throw new ApiError(409, 'DUPLICATE', 'Este pacote já está registado com esta hora');
      let rep: string[] = [];
      if (mode === 'replace') {
        rep = loadViews(db, cfg, c.userId!)
          .filter((x) => x.status === 'active' && PACKAGES.get(x.packageId)!.operator === p.operator)
          .map((x) => x.id);
      }
      db.prepare('INSERT INTO records (id, user_id, package_id, activated_at, used_gb, source, created_at, updated_at, price_mzn, gb_snap) VALUES (?,?,?,?,0,?,?,?,?,?)').run(id, c.userId!, p.id, activatedAt!, source, now, now, chargedMt ?? p.price, p.gb);
      for (const rid of rep) db.prepare('UPDATE records SET replaced_by = ?, updated_at = ? WHERE id = ?').run(id, now, rid);
      if (idem) db.prepare('INSERT OR REPLACE INTO idempotency (user_id, key, record_id, created_at) VALUES (?,?,?,?)').run(c.userId!, idem, id, now);
      return rep;
    });
    const views = loadViews(db, cfg, c.userId!);
    return { status: 201, body: { record: views.find((x) => x.id === id)!, replaced } };
  });

  r.add('PATCH', '/v1/records/:id', (c) => {
    const row = findOwned(db, c.userId!, c.params.id!);
    const v = new V(c.body);
    const activatedAt = v.num('activatedAt');
    v.done();
    const err = activationError(activatedAt!, cfg.now());
    if (err) throw badRequest(err, { activatedAt: err });
    db.prepare('UPDATE records SET activated_at = ?, updated_at = ? WHERE id = ?').run(activatedAt!, cfg.now(), row.id);
    return { body: { record: loadViews(db, cfg, c.userId!).find((x) => x.id === row.id)! } };
  });

  /** Remove (também serve de “Desfazer”): os registos que este tinha substituído voltam a estar ativos. */
  r.add('DELETE', '/v1/records/:id', (c) => {
    const row = findOwned(db, c.userId!, c.params.id!);
    tx(db, () => {
      const now = cfg.now();
      db.prepare('UPDATE records SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
      db.prepare('UPDATE records SET replaced_by = NULL, updated_at = ? WHERE replaced_by = ? AND user_id = ?').run(now, row.id, c.userId!);
    });
    return { status: 204 };
  });

  /** Saldo lido da operadora (USSD/SMS/manual) — corrige o consumo do registo. */
  r.add('POST', '/v1/records/:id/readings', (c) => {
    const row = findOwned(db, c.userId!, c.params.id!);
    const p = specOf(row)!;
    const v = new V(c.body);
    const remaining = v.num('remainingGb', { min: 0, max: 1000 });
    const source = v.oneOf('source', ['ussd', 'sms', 'manual'] as const);
    v.done();
    if (remaining! > p.gb * 1.5 + 0.01) throw badRequest(`O saldo lido (${remaining} GB) é maior do que o pacote (${round(p.gb, 2)} GB). Confirma se é o pacote certo.`, { remainingGb: 'Acima do volume do pacote' });
    db.prepare('INSERT INTO readings (id, user_id, record_id, remaining_gb, source, at) VALUES (?,?,?,?,?,?)').run(randomUUID(), c.userId!, row.id, Math.min(remaining!, p.gb), source!, cfg.now());
    return { status: 201, body: { record: loadViews(db, cfg, c.userId!).find((x) => x.id === row.id)! } };
  });

  r.add('GET', '/v1/records/:id/reconciliation', (c) => {
    findOwned(db, c.userId!, c.params.id!);
    const { rows, device, readings } = loadRows(db, cfg, c.userId!);
    const row = rows.find((x) => x.id === c.params.id)!;
    const p = specOf(row)!;
    const rd = readings.get(row.id) ?? null;
    const dev = device.has(row.id) ? device.get(row.id)! : null;
    const hasDevice = dev != null && dev > 0;
    const operatorUsed = rd ? row.used_gb : null; // leitura + consumo medido desde então
    // Por dia (fuso do utilizador)
    const tz = readSettings(getUser(db, c.userId!).settings).timeZone;
    const exp = expiresAt(p, row.activated_at) ?? cfg.now();
    const days = db.prepare("SELECT hour, SUM(fg_bytes + bg_bytes) AS b FROM usage_hourly WHERE user_id = ? AND net = 'mobile' AND hour >= ? AND hour < ? GROUP BY hour").all(c.userId!, row.activated_at, Math.min(exp, cfg.now())) as { hour: number; b: number }[];
    const byDay = new Map<string, number>();
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    for (const d of days) byDay.set(f.format(d.hour), (byDay.get(f.format(d.hour)) ?? 0) + d.b / 1024 / 1024);
    const validityDays = p.hours ? p.hours / 24 : (p.days ?? 30);
    return {
      body: {
        reconciliation: operatorUsed != null ? reconcile(p, operatorUsed, hasDevice ? dev : null) : { ...reconcile(p, hasDevice ? dev! : row.used_gb, null), operatorUsedGb: null },
        reading: rd ? { remainingGb: round(rd.remaining_gb), source: rd.source, at: rd.at } : null,
        daily: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, mb]) => ({ day, mb: Math.round(mb) })),
        idealDailyMb: Math.round((p.gb / validityDays) * 1024),
      },
    };
  });
}
