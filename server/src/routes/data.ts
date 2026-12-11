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

function usageRows(db: DB, userId: string, from: number, to: number): UsageRow[] {
  return db.prepare('SELECT hour, package_name, label, fg_bytes, bg_bytes FROM usage_hourly WHERE user_id = ? AND hour >= ? AND hour < ?').all(userId, from, to) as UsageRow[];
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
    const clean: [number, string, string, number, number][] = [];
    items!.forEach((it, i) => {
      const b = new V(it);
      const hour = b.num('hour', { int: true });
      const pkg = b.str('packageName', { max: 200 });
      const label = b.str('label', { max: 120 });
      const fg = b.num('fgBytes', { int: true, min: 0, max: 1e12 });
      const bg = b.num('bgBytes', { int: true, min: 0, max: 1e12 });
      try {
        b.done();
      } catch (e) {
        throw badRequest(`buckets[${i}]: ${(e as Error).message}`);
      }
      if (hour! % HOUR !== 0) throw badRequest(`buckets[${i}]: hour tem de ser o início de uma hora (UTC)`);
      if (hour! > now || hour! < now - 400 * DAY) throw badRequest(`buckets[${i}]: hora fora do intervalo aceite`);
      clean.push([hour!, pkg!, label!, fg!, bg!]);
    });
    tx(db, () => {
      // Idempotente: reenviar a mesma hora substitui o valor (o Android devolve totais por hora).
      const st = db.prepare('INSERT INTO usage_hourly (user_id, hour, package_name, label, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id, hour, package_name) DO UPDATE SET label = excluded.label, fg_bytes = excluded.fg_bytes, bg_bytes = excluded.bg_bytes');
      for (const row of clean) st.run(c.userId!, ...row);
    });
    const last = db.prepare('SELECT MAX(hour) AS h FROM usage_hourly WHERE user_id = ?').get(c.userId!) as { h: number | null };
    return { body: { accepted: clean.length, lastHour: last.h } };
  });

  r.add('GET', '/v1/usage/apps', (c) => {
    const { from, to } = range(c.query, cfg.now(), 30);
    const apps = appTotals(usageRows(db, c.userId!, from, to), from, to);
    const prevApps = new Map(appTotals(usageRows(db, c.userId!, from - (to - from), from), from - (to - from), from).map((a) => [a.packageName, a.gb]));
    const total = apps.reduce((s, a) => s + a.gb, 0);
    return {
      body: {
        from, to,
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

  r.add('GET', '/v1/usage/heatmap', (c) => {
    const { from, to } = range(c.query, cfg.now(), 7);
    const tz = readSettings(getUser(db, c.userId!).settings).timeZone;
    const pkg = c.query.get('package') ?? undefined;
    const bgOnly = c.query.get('mode') === 'background';
    return { body: { from, to, timeZone: tz, ...heatmap(usageRows(db, c.userId!, from, to), from, to, tz, pkg, bgOnly) } };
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
