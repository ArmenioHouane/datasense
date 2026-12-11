import type { Result, Router } from '../http/router.ts';
import type { DB } from '../db.ts';
import { tx } from '../db.ts';
import type { Config } from '../config.ts';
import { V } from '../http/validate.ts';
import { badRequest } from '../http/errors.ts';
import { CATALOG_VERSION, OPERATORS, PACKAGES, isOperator } from '../domain/catalog.ts';
import { DAY } from '../domain/packages.ts';
import { appTotals, ask, estimateNeed, heatmap, idealPlans, insights, type UsageRow } from '../domain/insights.ts';
import { getUser } from './me.ts';
import { readSettings } from './settings.ts';
import { loadViews } from './records.ts';

const HOUR = 3_600_000;

function range(q: URLSearchParams, now: number, defDays: number) {
  const to = q.has('to') ? Number(q.get('to')) : now;
  const from = q.has('from') ? Number(q.get('from')) : to - defDays * DAY;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw badRequest('Intervalo inválido');
  if (to - from > 400 * DAY) throw badRequest('Intervalo máximo de 400 dias');
  return { from, to };
}

export const NETS = ['mobile', 'wifi'] as const;
export type Net = (typeof NETS)[number];
type NetFilter = Net | 'all';

/** Consumo por hora. Por omissão só o móvel (SIM): é o único que gasta o pacote de dados. */
function usageRows(db: DB, userId: string, from: number, to: number, net: NetFilter = 'mobile', sim?: number): UsageRow[] {
  const where = ['user_id = ?', 'hour >= ?', 'hour < ?'];
  const args: (string | number)[] = [userId, from, to];
  if (net !== 'all') (where.push('net = ?'), args.push(net));
  if (sim !== undefined) (where.push('sim = ?'), args.push(sim));
  return db.prepare(`SELECT hour, package_name, label, fg_bytes, bg_bytes FROM usage_hourly WHERE ${where.join(' AND ')}`).all(...args) as UsageRow[];
}

function netParam(q: URLSearchParams): NetFilter {
  const n = q.get('net') ?? 'mobile';
  if (n !== 'mobile' && n !== 'wifi' && n !== 'all') throw badRequest('net inválido (mobile, wifi, all)');
  return n;
}

function simParam(q: URLSearchParams): number | undefined {
  if (!q.has('sim')) return undefined;
  const n = Number(q.get('sim'));
  if (!Number.isInteger(n) || n < 0 || n > 4) throw badRequest('sim inválido (0 a 4)');
  return n;
}

export function dataRoutes(r: Router, db: DB, cfg: Config) {
  /* ---------- Catálogo (público, com ETag) ---------- */
  r.add(
    'GET',
    '/v1/catalog',
    (c): Result => {
      const etag = `"${CATALOG_VERSION}"`;
      if (c.req.headers['if-none-match'] === etag) return { status: 304, headers: { etag } };
      return { body: { version: CATALOG_VERSION, operators: OPERATORS, packages: [...PACKAGES.values()] }, headers: { etag, 'cache-control': 'public, max-age=3600' } };
    },
    { auth: false },
  );

  /* ---------- Consumo (enviado pelo dispositivo) ---------- */
  r.add('POST', '/v1/usage', (c) => {
    const v = new V(c.body);
    const items = v.arr('buckets', 5000);
    v.done();
    const now = cfg.now();
    const clean: [number, string, string, Net, number, number, number][] = [];
    items!.forEach((it, i) => {
      const b = new V(it);
      const hour = b.num('hour', { int: true });
      const pkg = b.str('packageName', { max: 200 });
      const label = b.str('label', { max: 120 });
      const fg = b.num('fgBytes', { int: true, min: 0, max: 1e12 });
      const bg = b.num('bgBytes', { int: true, min: 0, max: 1e12 });
      const net = b.oneOf('net', NETS, true) ?? 'mobile';
      const sim = b.num('sim', { int: true, min: 0, max: 4, optional: true }) ?? 0;
      try {
        b.done();
      } catch (e) {
        throw badRequest(`buckets[${i}]: ${(e as Error).message}`);
      }
      if (hour! % HOUR !== 0) throw badRequest(`buckets[${i}]: hour tem de ser o início de uma hora (UTC)`);
      if (hour! > now || hour! < now - 400 * DAY) throw badRequest(`buckets[${i}]: hora fora do intervalo aceite`);
      clean.push([hour!, pkg!, label!, net, sim, fg!, bg!]);
    });
    tx(db, () => {
      // Idempotente: reenviar a mesma hora substitui o valor (o Android devolve totais por hora).
      const st = db.prepare(
        'INSERT INTO usage_hourly (user_id, hour, package_name, label, net, sim, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id, hour, package_name, net) DO UPDATE SET label = excluded.label, sim = excluded.sim, fg_bytes = excluded.fg_bytes, bg_bytes = excluded.bg_bytes',
      );
      for (const [hour, pkg, label, net, sim, fg, bg] of clean) st.run(c.userId!, hour, pkg, label, net, sim, fg, bg);
    });
    const last = db.prepare("SELECT MAX(hour) AS h FROM usage_hourly WHERE user_id = ? AND net = 'mobile'").get(c.userId!) as { h: number | null };
    return { body: { accepted: clean.length, lastHour: last.h } };
  });

  r.add('GET', '/v1/usage/apps', (c) => {
    const { from, to } = range(c.query, cfg.now(), 30);
    const net = netParam(c.query);
    const sim = simParam(c.query);
    const apps = appTotals(usageRows(db, c.userId!, from, to, net, sim), from, to);
    const prevApps = new Map(appTotals(usageRows(db, c.userId!, from - (to - from), from, net, sim), from - (to - from), from).map((a) => [a.packageName, a.gb]));
    const total = apps.reduce((s, a) => s + a.gb, 0);
    return {
      body: {
        from, to, net,
        totalGb: total,
        backgroundGb: apps.reduce((s, a) => s + a.bgGb, 0),
        apps: apps.map((a) => {
          const before = prevApps.get(a.packageName) ?? 0;
          // Só compara com um período anterior com consumo significativo (evita “+8000%” com dados parciais).
          const comparable = before >= Math.max(0.05, a.gb * 0.2);
          return { ...a, share: total ? a.gb / total : 0, deltaPct: comparable ? Math.round((a.gb / before - 1) * 100) : null };
        }),
      },
    };
  });

  /** Totais por rede e por SIM no período + última hora recebida (para conciliar com as Definições do Android). */
  r.add('GET', '/v1/usage/overview', (c) => {
    const { from, to } = range(c.query, cfg.now(), 30);
    const GB = 1024 ** 3;
    const row = (net: Net) => db.prepare('SELECT COALESCE(SUM(fg_bytes + bg_bytes), 0) AS b, COALESCE(SUM(bg_bytes), 0) AS bg, MAX(hour) AS last FROM usage_hourly WHERE user_id = ? AND net = ? AND hour >= ? AND hour < ?').get(c.userId!, net, from, to) as { b: number; bg: number; last: number | null };
    const m = row('mobile');
    const w = row('wifi');
    const sims = db.prepare("SELECT sim, SUM(fg_bytes + bg_bytes) AS b FROM usage_hourly WHERE user_id = ? AND net = 'mobile' AND hour >= ? AND hour < ? GROUP BY sim ORDER BY sim").all(c.userId!, from, to) as { sim: number; b: number }[];
    return {
      body: {
        from, to,
        mobile: { gb: m.b / GB, backgroundGb: m.bg / GB, lastHour: m.last },
        wifi: { gb: w.b / GB, backgroundGb: w.bg / GB, lastHour: w.last },
        sims: sims.map((x) => ({ sim: x.sim, gb: x.b / GB })),
      },
    };
  });

  r.add('GET', '/v1/usage/heatmap', (c) => {
    const { from, to } = range(c.query, cfg.now(), 7);
    const tz = readSettings(getUser(db, c.userId!).settings).timeZone;
    const pkg = c.query.get('package') ?? undefined;
    const bgOnly = c.query.get('mode') === 'background';
    const net = netParam(c.query);
    return { body: { from, to, net, timeZone: tz, ...heatmap(usageRows(db, c.userId!, from, to, net, simParam(c.query)), from, to, tz, pkg, bgOnly) } };
  });

  /* ---------- Insights, pacote ideal, perguntar ---------- */
  r.add('GET', '/v1/insights', (c) => {
    const u = getUser(db, c.userId!);
    const tz = readSettings(u.settings).timeZone;
    const now = cfg.now();
    const views = loadViews(db, cfg, u.id);
    return { body: { insights: insights(views, usageRows(db, u.id, now - 28 * DAY, now), now, tz) } };
  });

  r.add('GET', '/v1/insights/ideal', (c) => {
    const u = getUser(db, c.userId!);
    const op = c.query.get('operator') ?? u.operator;
    if (!isOperator(op)) throw badRequest('Operadora inválida');
    const now = cfg.now();
    const views = loadViews(db, cfg, u.id);
    const need = estimateNeed(views, usageRows(db, u.id, now - 28 * DAY, now), now, readSettings(u.settings).timeZone);
    if (!need) return { body: { need: null, options: [] } };
    const current = [...views].reverse().find((v) => v.status !== 'replaced' && PACKAGES.get(v.packageId)!.operator === op)?.packageId ?? null;
    return { body: { need, options: idealPlans(op, need, current) } };
  });

  r.add('POST', '/v1/ask', (c) => {
    const v = new V(c.body);
    const q = v.str('question', { min: 2, max: 300 });
    v.done();
    const u = getUser(db, c.userId!);
    const now = cfg.now();
    const op = isOperator(u.operator) ? u.operator : 'vodacom';
    return { body: ask(q!, { views: loadViews(db, cfg, u.id), usage: usageRows(db, u.id, now - 60 * DAY, now), now, tz: readSettings(u.settings).timeZone, operator: op }) };
  });
}
