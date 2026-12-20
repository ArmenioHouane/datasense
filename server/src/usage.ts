import type { DB } from './db.ts';
import { tx } from './db.ts';
import { DAY } from './domain/packages.ts';
import type { UsageRow } from './domain/insights.ts';
import { localParts } from './domain/time.ts';

/**
 * Consumo agregado por dia (usage_daily) a partir de usage_hourly.
 * - O dia é no fuso do utilizador; usage_daily_meta guarda o fuso com que as linhas foram construídas
 *   (se mudar, ou se ainda não existir — backfill —, o utilizador é reconstruído a partir das horas).
 * - usage_hourly só guarda 90 dias (heatmap, atribuição a pacotes); usage_daily guarda 730 dias.
 */
const HOUR = 3_600_000;
export const HOURLY_RETENTION = 90 * DAY;
export const DAILY_RETENTION = 730 * DAY;

type Net = 'mobile' | 'wifi';
type NetFilter = Net | 'all';

export function localDay(t: number, tz: string): string {
  const p = localParts(t, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Um instante (alinhado à hora) que cai dentro do dia local `day`. */
function dayInstant(day: string, tz: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  let t = Date.UTC(y, m - 1, d, 12);
  for (let i = 0; i < 3; i++) {
    const cur = localDay(t, tz);
    if (cur === day) return t;
    t += cur < day ? DAY : -DAY;
  }
  return t;
}

/** Primeira hora e hora seguinte à última do dia local que contém `t` (grelha horária UTC). */
function dayBounds(t: number, tz: string): { start: number; end: number } {
  const d = localDay(t, tz);
  let s = Math.floor(t / HOUR) * HOUR;
  while (localDay(s - HOUR, tz) === d) s -= HOUR;
  let e = Math.floor(t / HOUR) * HOUR + HOUR;
  while (localDay(e, tz) === d) e += HOUR;
  return { start: s, end: e };
}

export function hourlyRows(db: DB, userId: string, from: number, to: number, net: NetFilter = 'mobile', sim?: number): UsageRow[] {
  const where = ['user_id = ?', 'hour >= ?', 'hour < ?'];
  const args: (string | number)[] = [userId, from, to];
  if (net !== 'all') (where.push('net = ?'), args.push(net));
  if (sim !== undefined) (where.push('sim = ?'), args.push(sim));
  // Soma sobre dispositivos (device_id): a mesma conta pode medir em vários telemóveis.
  return db
    .prepare(`SELECT hour, package_name, MAX(label) AS label, SUM(fg_bytes) AS fg_bytes, SUM(bg_bytes) AS bg_bytes FROM usage_hourly WHERE ${where.join(' AND ')} GROUP BY hour, package_name, net`)
    .all(...args) as UsageRow[];
}

/**
 * Parte [from, to) em dias locais completos (lidos de usage_daily) e margens horárias (lidas de usage_hourly),
 * de modo que o resultado seja exatamente o mesmo que ler tudo por hora.
 */
export function splitRange(from: number, to: number, tz: string): { hourly: [number, number][]; days: [string, string] | null } {
  const whole = { hourly: [[from, to]] as [number, number][], days: null };
  const b0 = Math.ceil(from / HOUR) * HOUR;
  const b1 = Math.ceil(to / HOUR) * HOUR;
  if (b1 - b0 < 24 * HOUR) return whole;
  const d0 = localDay(b0, tz);
  let headEnd = b0;
  if (localDay(b0 - HOUR, tz) === d0) while (headEnd < b1 && localDay(headEnd, tz) === d0) headEnd += HOUR;
  const last = b1 - HOUR;
  const dl = localDay(last, tz);
  let tailStart = b1;
  let dayEnd = localDay(b1, tz);
  if (dayEnd === dl) {
    tailStart = last;
    while (localDay(tailStart - HOUR, tz) === dl) tailStart -= HOUR;
    dayEnd = dl;
  }
  if (headEnd >= tailStart) return whole;
  const dayFirst = localDay(headEnd, tz);
  if (dayFirst >= dayEnd) return whole;
  const hourly: [number, number][] = [];
  if (headEnd > b0) hourly.push([from, headEnd]);
  if (tailStart < b1) hourly.push([tailStart, to]);
  return { hourly, days: [dayFirst, dayEnd] };
}

/**
 * Linhas de consumo para [from, to): dias completos vêm de usage_daily (a hora de cada linha é um instante desse dia),
 * as margens vêm de usage_hourly. Com filtro de SIM usa só horas (usage_daily não guarda o SIM).
 * Não serve para análises por hora do dia (heatmap, madrugada): usar hourlyRows.
 */
export function usageRowsAuto(db: DB, userId: string, from: number, to: number, tz: string, net: NetFilter = 'mobile', sim?: number): UsageRow[] {
  if (sim !== undefined) return hourlyRows(db, userId, from, to, net, sim);
  ensureDaily(db, userId, tz);
  const { hourly, days } = splitRange(from, to, tz);
  const out: UsageRow[] = [];
  for (const [a, b] of hourly) out.push(...hourlyRows(db, userId, a, b, net));
  if (days) {
    const args: (string | number)[] = [userId, days[0], days[1]];
    if (net !== 'all') args.push(net);
    const rows = db
      .prepare(`SELECT day, package_name, MAX(label) AS label, SUM(fg_bytes) AS fg_bytes, SUM(bg_bytes) AS bg_bytes FROM usage_daily WHERE user_id = ? AND day >= ? AND day < ?${net !== 'all' ? ' AND net = ?' : ''} GROUP BY day, package_name`)
      .all(...args) as { day: string; package_name: string; label: string; fg_bytes: number; bg_bytes: number }[];
    const at = new Map<string, number>();
    for (const r of rows) {
      let t = at.get(r.day);
      if (t === undefined) at.set(r.day, (t = dayInstant(r.day, tz)));
      out.push({ hour: t, package_name: r.package_name, label: r.label, fg_bytes: r.fg_bytes, bg_bytes: r.bg_bytes });
    }
  }
  return out;
}

/** Garante que usage_daily do utilizador existe e foi construída com este fuso (backfill / mudança de fuso). */
export function ensureDaily(db: DB, userId: string, tz: string): void {
  const meta = db.prepare('SELECT tz FROM usage_daily_meta WHERE user_id = ?').get(userId) as { tz: string } | undefined;
  if (meta?.tz === tz) return;
  tx(db, () => {
    const span = db.prepare('SELECT MIN(hour) AS minH, MAX(hour) AS maxH FROM usage_hourly WHERE user_id = ?').get(userId) as { minH: number | null; maxH: number | null };
    if (span.minH != null && span.maxH != null) {
      // Dias anteriores às horas guardadas (já expiradas) ficam como estão.
      db.prepare('DELETE FROM usage_daily WHERE user_id = ? AND day >= ?').run(userId, localDay(span.minH, tz));
      const acc = new Map<string, { day: string; pkg: string; net: string; device: string; label: string; fg: number; bg: number }>();
      const days = new Map<number, string>();
      const windowMs = 14 * DAY;
      const chunkStmt = db.prepare('SELECT hour, package_name, net, device_id, label, fg_bytes, bg_bytes FROM usage_hourly WHERE user_id = ? AND hour >= ? AND hour < ? ORDER BY hour');
      for (let w = span.minH; w <= span.maxH; w += windowMs) {
        const rows = chunkStmt.all(userId, w, w + windowMs) as { hour: number; package_name: string; net: string; device_id: string; label: string; fg_bytes: number; bg_bytes: number }[];
        for (const r of rows) {
          let day = days.get(r.hour);
          if (day === undefined) {
            day = localDay(r.hour, tz);
            days.set(r.hour, day);
          }
          const k = `${day}|${r.package_name}|${r.net}|${r.device_id}`;
          const a = acc.get(k);
          if (a) (a.fg += r.fg_bytes, a.bg += r.bg_bytes, (a.label = r.label));
          else acc.set(k, { day, pkg: r.package_name, net: r.net, device: r.device_id, label: r.label, fg: r.fg_bytes, bg: r.bg_bytes });
        }
      }
      const ins = db.prepare('INSERT OR REPLACE INTO usage_daily (user_id, day, package_name, net, device_id, label, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?,?)');
      for (const a of acc.values()) ins.run(userId, a.day, a.pkg, a.net, a.device, a.label, a.fg, a.bg);
    }
    db.prepare('INSERT INTO usage_daily_meta (user_id, tz) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET tz = excluded.tz').run(userId, tz);
  });
}

export type UsageItem = { hour: number; pkg: string; label: string; net: Net; sim: number; fg: number; bg: number };

type HourVal = { fg_bytes: number; bg_bytes: number; sim: number };

/**
 * Grava as horas e atualiza usage_daily. Idempotente: os dias dentro da retenção horária são recalculados
 * a partir de usage_hourly; dias (parcialmente) fora dela — onde as horas já podem ter sido apagadas — usam a diferença
 * face ao valor horário anterior. Chamar fora de uma transação (abre a sua).
 *
 * `deviceId`: cada telemóvel da conta grava as suas próprias linhas (a chave inclui o dispositivo) e as leituras somam-nos.
 * Linhas antigas (sem dispositivo, device_id '') que coincidam com uma hora enviada por um dispositivo identificado são
 * adotadas por ele (apagadas), para a atualização da app não contar essas horas duas vezes.
 * Devolve `true` se alguma hora é nova ou mudou de valor (o cliente só recarrega os ecrãs nesse caso).
 */
export function recordUsage(db: DB, userId: string, tz: string, now: number, items: UsageItem[], deviceId = ''): boolean {
  ensureDaily(db, userId, tz);
  return tx(db, () => {
    let changed = false;
    const getOld = db.prepare('SELECT fg_bytes, bg_bytes, sim FROM usage_hourly WHERE user_id = ? AND hour = ? AND package_name = ? AND net = ? AND device_id = ?');
    const putHour = db.prepare(
      'INSERT INTO usage_hourly (user_id, hour, package_name, label, net, device_id, sim, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id, hour, package_name, net, device_id) DO UPDATE SET label = excluded.label, sim = excluded.sim, fg_bytes = excluded.fg_bytes, bg_bytes = excluded.bg_bytes',
    );
    const delLegacy = db.prepare("DELETE FROM usage_hourly WHERE user_id = ? AND hour = ? AND package_name = ? AND net = ? AND device_id = ''");
    const subLegacyDay = db.prepare("UPDATE usage_daily SET fg_bytes = MAX(0, fg_bytes - ?), bg_bytes = MAX(0, bg_bytes - ?) WHERE user_id = ? AND day = ? AND package_name = ? AND net = ? AND device_id = ''");
    const addDay = db.prepare(
      'INSERT INTO usage_daily (user_id, day, package_name, net, device_id, label, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id, day, package_name, net, device_id) DO UPDATE SET label = excluded.label, fg_bytes = MAX(0, fg_bytes + ?), bg_bytes = MAX(0, bg_bytes + ?)',
    );
    const bounds = new Map<string, { start: number; end: number }>();
    const retainFrom = now - HOURLY_RETENTION;
    const redo = new Map<string, { day: string; start: number; end: number; pkg: string; net: Net; label: string }>();
    for (const it of items) {
      const day = localDay(it.hour, tz);
      let b = bounds.get(day);
      if (!b) bounds.set(day, (b = dayBounds(it.hour, tz)));
      const own = getOld.get(userId, it.hour, it.pkg, it.net, deviceId) as HourVal | undefined;
      const legacy = deviceId ? (getOld.get(userId, it.hour, it.pkg, it.net, '') as HourVal | undefined) : undefined;
      const prev = own ?? legacy;
      if (!prev || prev.fg_bytes !== it.fg || prev.bg_bytes !== it.bg || prev.sim !== it.sim) changed = true;
      putHour.run(userId, it.hour, it.pkg, it.label, it.net, deviceId, it.sim, it.fg, it.bg);
      if (legacy) delLegacy.run(userId, it.hour, it.pkg, it.net);
      if (b.start >= retainFrom) redo.set(`${day}|${it.pkg}|${it.net}`, { day, start: b.start, end: b.end, pkg: it.pkg, net: it.net, label: it.label });
      else {
        const dfg = it.fg - (own?.fg_bytes ?? 0);
        const dbg = it.bg - (own?.bg_bytes ?? 0);
        addDay.run(userId, day, it.pkg, it.net, deviceId, it.label, Math.max(0, dfg), Math.max(0, dbg), dfg, dbg);
        if (legacy) subLegacyDay.run(legacy.fg_bytes, legacy.bg_bytes, userId, day, it.pkg, it.net);
      }
    }
    // Dias dentro da retenção: refaz as linhas diárias (uma por dispositivo) a partir das horas.
    const delDay = db.prepare('DELETE FROM usage_daily WHERE user_id = ? AND day = ? AND package_name = ? AND net = ?');
    const fillDay = db.prepare(
      'INSERT INTO usage_daily (user_id, day, package_name, net, device_id, label, fg_bytes, bg_bytes) SELECT user_id, ?, package_name, net, device_id, ?, SUM(fg_bytes), SUM(bg_bytes) FROM usage_hourly WHERE user_id = ? AND package_name = ? AND net = ? AND hour >= ? AND hour < ? GROUP BY device_id',
    );
    for (const r of redo.values()) {
      delDay.run(userId, r.day, r.pkg, r.net);
      fillDay.run(r.day, r.label, userId, r.pkg, r.net, r.start, r.end);
    }
    return changed;
  });
}

/** Retenção: horas > 90 dias e dias > 730 dias. */
export function purgeOldUsage(db: DB, now: number, freeze?: (userId: string) => void): { hourly: number; daily: number } {
  // Antes de apagar horas, deixa quem as tem gravar o consumo final dos pacotes expirados (senão passava a 0).
  if (freeze) {
    const users = db.prepare('SELECT DISTINCT user_id FROM usage_hourly WHERE hour < ?').all(now - HOURLY_RETENTION) as { user_id: string }[];
    for (const u of users) freeze(u.user_id);
  }
  const h = db.prepare('DELETE FROM usage_hourly WHERE hour < ?').run(now - HOURLY_RETENTION);
  const d = db.prepare('DELETE FROM usage_daily WHERE day < ?').run(new Date(now - DAILY_RETENTION).toISOString().slice(0, 10));
  return { hourly: Number(h.changes), daily: Number(d.changes) };
}

const lastPurge = new WeakMap<DB, number>();

/** No máximo uma limpeza por dia (UTC) e por processo/base de dados. */
export function maybePurgeOldUsage(db: DB, now: number, freeze?: (userId: string) => void): void {
  const day = Math.floor(now / DAY);
  if (lastPurge.get(db) === day) return;
  lastPurge.set(db, day);
  purgeOldUsage(db, now, freeze);
}
