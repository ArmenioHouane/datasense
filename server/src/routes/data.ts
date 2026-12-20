import type { Result, Router } from '../http/router.ts';
import type { DB } from '../db.ts';
import type { Config } from '../config.ts';
import { V } from '../http/validate.ts';
import { badRequest } from '../http/errors.ts';
import { CATALOG_VERSION, OPERATORS, PACKAGES, isOperator } from '../domain/catalog.ts';
import { DAY } from '../domain/packages.ts';
import { appTotals, ask, estimateNeed, heatmap, idealPlans, insights } from '../domain/insights.ts';
import { getUser } from './me.ts';
import { readSettings } from './settings.ts';
import { loadRows, loadViews } from './records.ts';
import { hourlyRows, localDay, maybePurgeOldUsage, recordUsage, usageRowsAuto, type UsageItem } from '../usage.ts';

const tzOf = (db: DB, userId: string) => readSettings(getUser(db, userId).settings).timeZone;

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
const usageRows = hourlyRows;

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
    // Identificador estável da instalação (várias instalações na mesma conta somam-se em vez de se sobrescreverem).
    const deviceId = v.str('deviceId', { optional: true, max: 64, pattern: /^[A-Za-z0-9-]{1,64}$/, msg: 'deviceId inválido' }) ?? '';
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
    // Idempotente: reenviar a mesma hora substitui o valor (o Android devolve totais por hora); usage_daily é recalculado.
    const rowsIn: UsageItem[] = clean.map(([hour, pkg, label, net, sim, fg, bg]) => ({ hour, pkg, label, net, sim, fg, bg }));
    const changed = recordUsage(db, c.userId!, tzOf(db, c.userId!), now, rowsIn, deviceId);
    maybePurgeOldUsage(db, now, (uid) => void loadRows(db, cfg, uid));
    const last = db.prepare("SELECT MAX(hour) AS h FROM usage_hourly WHERE user_id = ? AND net = 'mobile'").get(c.userId!) as { h: number | null };
    return { body: { accepted: clean.length, lastHour: last.h, changed } };
  });

  r.add('GET', '/v1/usage/apps', (c) => {
    const { from, to } = range(c.query, cfg.now(), 30);
    const net = netParam(c.query);
    const sim = simParam(c.query);
    const tz = tzOf(db, c.userId!);
    const apps = appTotals(usageRowsAuto(db, c.userId!, from, to, tz, net, sim), from, to);
    const prevApps = new Map(appTotals(usageRowsAuto(db, c.userId!, from - (to - from), from, tz, net, sim), from - (to - from), from).map((a) => [a.packageName, a.gb]));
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
    const tz = tzOf(db, c.userId!);
    const row = (net: Net) => {
      const rows = usageRowsAuto(db, c.userId!, from, to, tz, net);
      const last = db.prepare('SELECT MAX(hour) AS last FROM usage_hourly WHERE user_id = ? AND net = ? AND hour >= ? AND hour < ?').get(c.userId!, net, from, to) as { last: number | null };
      let fg = 0;
      let bg = 0;
      for (const x of rows) (fg += x.fg_bytes, (bg += x.bg_bytes));
      return { b: fg + bg, bg, last: last.last };
    };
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

  /** Totais por dia local (móvel e Wi-Fi) nos últimos N dias numa única consulta (evita N+1 no assistente). */
  r.add('GET', '/v1/usage/daily', (c) => {
    const raw = Number(c.query.get('days') ?? 7);
    const days = Number.isFinite(raw) ? Math.min(30, Math.max(1, Math.trunc(raw))) : 7;
    const now = cfg.now();
    const tz = tzOf(db, c.userId!);
    const GB = 1024 ** 3;
    const dayKeys: string[] = [];
    const seen = new Set<string>();
    for (let k = days - 1; k >= 0; k--) {
      const key = localDay(now - k * DAY, tz);
      if (!seen.has(key)) {
        seen.add(key);
        dayKeys.push(key);
      }
    }
    const mobileMap = new Map<string, number>();
    const wifiMap = new Map<string, number>();
    const from = now - (days + 1) * DAY;
    for (const x of usageRowsAuto(db, c.userId!, from, now, tz, 'mobile')) {
      const k = localDay(x.hour, tz);
      if (seen.has(k)) mobileMap.set(k, (mobileMap.get(k) ?? 0) + (x.fg_bytes + x.bg_bytes) / GB);
    }
    for (const x of usageRowsAuto(db, c.userId!, from, now, tz, 'wifi')) {
      const k = localDay(x.hour, tz);
      if (seen.has(k)) wifiMap.set(k, (wifiMap.get(k) ?? 0) + (x.fg_bytes + x.bg_bytes) / GB);
    }
    const byDay = dayKeys.map((day) => ({
      day,
      mobileGb: Math.round((mobileMap.get(day) ?? 0) * 100) / 100,
      wifiGb: Math.round((wifiMap.get(day) ?? 0) * 100) / 100,
    }));
    const totalMobileGb = Math.round(byDay.reduce((a, x) => a + x.mobileGb, 0) * 100) / 100;
    return { body: { days, timeZone: tz, totalMobileGb, byDay } };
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
    // Últimos 14 dias por hora (comparação semanal, madrugada); 14–28 dias só por dia (necessidade diária).
    const recent = usageRows(db, u.id, now - 14 * DAY, now);
    const older = usageRowsAuto(db, u.id, now - 28 * DAY, now - 14 * DAY, tz);
    return { body: { insights: insights(views, [...older, ...recent], now, tz, recent) } };
  });

  r.add('GET', '/v1/insights/ideal', (c) => {
    const u = getUser(db, c.userId!);
    const op = c.query.get('operator') ?? u.operator;
    if (!isOperator(op)) throw badRequest('Operadora inválida');
    const now = cfg.now();
    const views = loadViews(db, cfg, u.id);
    const tz = readSettings(u.settings).timeZone;
    const need = estimateNeed(views, usageRowsAuto(db, u.id, now - 28 * DAY, now, tz), now, tz);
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
    const tz = readSettings(u.settings).timeZone;
    return { body: ask(q!, { views: loadViews(db, cfg, u.id), usage: usageRowsAuto(db, u.id, now - 60 * DAY, now, tz), now, tz, operator: op }) };
  });
}
