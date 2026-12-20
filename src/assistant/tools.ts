import type { AppsUsage, Heatmap, HistoryFilter, Insight, OperatorId, PackageRecord, RecordList, UsageDaily, UsageOverview, Need, PlanOption } from '../api/types';

/** Parte da API de que as tools precisam (estrutural: `api` de rn/api.ts cumpre-a). */
export type ToolApi = {
  records: { list: (status?: HistoryFilter) => Promise<RecordList> };
  usage: {
    apps: (from: number, to: number, opts?: { net?: 'mobile' | 'wifi' | 'all' }) => Promise<AppsUsage>;
    overview: (from: number, to: number) => Promise<UsageOverview>;
    daily?: (days?: number) => Promise<UsageDaily>;
    heatmap: (from: number, to: number, opts?: { net?: 'mobile' | 'wifi' | 'all' }) => Promise<Heatmap>;
  };
  insights: { list: () => Promise<{ insights: Insight[] }>; ideal: (operator?: OperatorId) => Promise<{ need: Need | null; options: PlanOption[] }> };
};

export type ToolEnv = {
  api: ToolApi;
  now: () => number;
  operator: string;
  /** Nome legível do pacote (catálogo); opcional. */
  packageName?: (id: string) => string | null;
  /** Se definido, valida o id proposto. */
  hasPackage?: (id: string) => boolean;
  /** Pacotes do catálogo da operadora do utilizador (para list_packages). */
  listPackages?: () => { packageId: string; name: string; priceMzn: number; gb: number; validityDays: number | null }[];
  /** Fuso do utilizador (dias de get_usage_by_day); por omissão UTC. */
  timeZone?: string;
  /** Preço (MZN) de um pacote do catálogo (get_spending / get_package_history). */
  packagePrice?: (id: string) => number | null;
  /** Estado da medição neste telemóvel (get_measurement_health). Sem isto devolve UNAVAILABLE. */
  measurement?: () => MeasurementState | null;
};

export type MeasurementState = {
  /** Permissão de acesso ao uso das apps; null = desconhecido. */
  usageAccess: boolean | null;
  /** Medição em 2.º plano agendada/ativa; null = desconhecido. */
  backgroundActive?: boolean | null;
  /** Última sincronização do consumo (ms); null = nunca. */
  lastSyncAt: number | null;
  syncing?: boolean;
  /** Última tentativa falhou. */
  lastSyncFailed?: boolean;
};

export const ALERT_KINDS = ['h24', 'h3', 'suggest', 'pace', 'night', 'weekly', 'quiet', 'renew'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
const isAlertKind = (v: unknown): v is AlertKind => typeof v === 'string' && (ALERT_KINDS as readonly string[]).includes(v);

/** Propostas de definições: a UI mostra-as e o utilizador confirma. */
export type SettingsProposal =
  | { kind: 'alert'; alert: AlertKind; enabled: boolean; lowBalancePct?: number }
  | { kind: 'quiet'; startHour: number; endHour: number };

/** Ecrãs que o assistente pode sugerir (open_screen). */
export const SCREENS = ['Packages', 'Usage', 'Insights', 'Behavior', 'Catalog', 'ActivationTime', 'SettingsAlerts', 'SettingsBackground', 'SettingsSim', 'SettingsPrivacy', 'Settings'] as const;
export type SuggestedScreen = (typeof SCREENS)[number];
const isScreen = (v: unknown): v is SuggestedScreen => typeof v === 'string' && (SCREENS as readonly string[]).includes(v);

export const MAX_RESULT_CHARS = 8000;
const DAY = 86_400_000;

export const TOOL_LABELS: Record<string, string> = {
  get_active_package: 'o teu pacote ativo',
  get_usage_by_app: 'o consumo por app',
  get_usage_summary: 'o resumo de consumo',
  get_package_history: 'o histórico de pacotes',
  get_ideal_plan: 'o plano ideal',
  get_hourly_pattern: 'o consumo por hora',
  propose_register_package: 'a proposta de registo',
  list_packages: 'os pacotes da operadora',
  get_usage_by_day: 'o consumo por dia',
  get_insights: 'os insights',
  open_screen: 'o ecrã sugerido',
  get_package_forecast: 'a projeção do pacote',
  compare_periods: 'a comparação de períodos',
  get_habits: 'os teus hábitos de consumo',
  get_spending: 'o gasto em pacotes',
  get_app_trend: 'a evolução da app',
  get_measurement_health: 'o estado da medição',
  get_sms_charges: 'o custo cobrado',
  propose_alert: 'a proposta de alerta',
  propose_quiet_hours: 'a proposta de silêncio',
};

const r2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const r1 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;

function intIn(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** Garante ≤ 8 KB: encurta o maior array (de topo ou aninhado um nível) até caber. */
export function fit(value: unknown, max = MAX_RESULT_CHARS): string {
  let s = JSON.stringify(value) ?? 'null';
  if (s.length <= max) return s;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = { ...(value as Record<string, unknown>) };
    for (let guard = 0; guard < 64 && s.length > max; guard++) {
      let key: string | null = null;
      let len = 0;
      for (const [k, v] of Object.entries(o)) if (Array.isArray(v) && v.length > 1 && v.length > len) { key = k; len = v.length; }
      if (!key) break;
      o[key] = (o[key] as unknown[]).slice(0, Math.ceil(len / 2));
      o.truncated = true;
      s = JSON.stringify(o);
    }
    if (s.length <= max) return s;
  }
  return JSON.stringify({ error: 'RESULT_TOO_LARGE' });
}

const rec = (e: ToolEnv, r: PackageRecord) => ({
  packageId: r.packageId,
  name: e.packageName?.(r.packageId) ?? undefined,
  priceMzn: e.packagePrice?.(r.packageId) ?? undefined,
  costPerUsedGb: typeof r.costPerUsedGb === 'number' ? r2(r.costPerUsedGb) : null,
  status: r.status,
  activatedAt: r.activatedAt,
  expiresAt: r.expiresAt,
  usedGb: r2(r.usedGb),
  freeGb: r2(r.freeGb),
  lostGb: r2(r.lostGb),
  lostMzn: Math.round(r.lostMzn),
});

function parseHint(v: unknown, now: number): number | null {
  let t: number | null = null;
  if (typeof v === 'number' && Number.isFinite(v)) t = v;
  else if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    t = Number.isFinite(n) ? n : Date.parse(v);
    if (!Number.isFinite(t)) t = null;
  }
  if (t === null) return null;
  if (t < 1e11) t *= 1000; // segundos → ms
  return t <= now + 60_000 && t >= now - 30 * DAY ? Math.round(t) : null;
}

/** Partes da data local (no fuso) de um instante. */
function zoned(ts: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ts))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}
const dayLabel = (ts: number, tz: string) => {
  const p = zoned(ts, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};
/** Instante (ms) em que começa o dia local que contém `ts`. */
export function localDayStart(ts: number, tz: string): number {
  const p = zoned(ts, tz);
  const wall = Date.UTC(p.year, p.month - 1, p.day);
  const off = (t: number) => { const z = zoned(t, tz); return Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second) - Math.floor(t / 1000) * 1000; };
  let t = wall - off(wall);
  t = wall - off(t);
  return t;
}

async function inBatches<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

async function run(name: string, input: Record<string, unknown>, e: ToolEnv): Promise<unknown> {
  const now = e.now();
  switch (name) {
    case 'get_active_package': {
      const l = await e.api.records.list('active');
      const a = [...l.records].filter((r) => r.status === 'active').sort((x, y) => y.activatedAt - x.activatedAt)[0];
      return a ? { active: rec(e, a) } : { active: null };
    }
    case 'get_usage_by_app': {
      const days = intIn(input.days, 7, 1, 90);
      const limit = intIn(input.limit, 8, 1, 20);
      const u = await e.api.usage.apps(now - days * DAY, now, { net: 'mobile' });
      return {
        days,
        totalGb: r2(u.totalGb),
        backgroundGb: r2(u.backgroundGb),
        apps: u.apps.slice(0, limit).map((a) => ({ app: String(a.label).slice(0, 40), gb: r2(a.gb), backgroundGb: r2(a.bgGb), sharePct: r1(a.share * 100), deltaPct: a.deltaPct === null ? null : r1(a.deltaPct) })),
      };
    }
    case 'get_usage_summary': {
      const days = intIn(input.days, 7, 1, 90);
      const o = await e.api.usage.overview(now - days * DAY, now);
      return { days, mobileGb: r2(o.mobile.gb), mobileBackgroundGb: r2(o.mobile.backgroundGb), wifiGb: r2(o.wifi.gb), avgMobileGbPerDay: r2(o.mobile.gb / days) };
    }
    case 'get_package_history': {
      const limit = intIn(input.limit, 10, 1, 20);
      const l = await e.api.records.list('all');
      const sorted = [...l.records].sort((x, y) => y.activatedAt - x.activatedAt);
      return { total: l.records.length, records: sorted.slice(0, limit).map((r) => rec(e, r)) };
    }
    case 'get_spending': {
      const nMonths = intIn(input.months, 6, 1, 12);
      const l = await e.api.records.list('all');
      const sm = l.summary;
      const months = [...(l.months ?? [])].sort((a, b) => String(b.month).localeCompare(String(a.month))).slice(0, nMonths).map((m) => ({ month: m.month, label: m.label, packages: m.count, spentMzn: Math.round(m.spent), boughtGb: r2(m.boughtGb), usedGb: r2(m.usedGb), lostMzn: Math.round(m.lostMzn), costPerUsedGb: m.costPerUsedGb === null ? null : r2(m.costPerUsedGb) }));
      const recent = [...l.records].sort((x, y) => y.activatedAt - x.activatedAt).slice(0, 5).map((r) => ({ packageId: r.packageId, name: e.packageName?.(r.packageId) ?? undefined, priceMzn: e.packagePrice?.(r.packageId) ?? undefined, activatedAt: r.activatedAt, status: r.status, usedGb: r2(r.usedGb), lostMzn: Math.round(r.lostMzn), costPerUsedGb: typeof r.costPerUsedGb === 'number' ? r2(r.costPerUsedGb) : null }));
      return {
        totalSpentMzn: Math.round(sm.spent),
        packages: sm.count,
        boughtGb: r2(sm.boughtGb),
        usedGb: r2(sm.usedGb),
        lostGb: r2(sm.lostGb),
        lostMzn: Math.round(sm.lostMzn),
        costPerUsedGb: sm.usedGb > 0.001 ? r2(sm.spent / sm.usedGb) : null,
        months,
        recentPackages: recent,
      };
    }
    case 'get_app_trend': {
      const q = typeof input.app === 'string' ? input.app.trim().toLowerCase().slice(0, 60) : '';
      if (!q) return { error: 'INVALID_INPUT: app' };
      const days = intIn(input.days, 14, 1, 30);
      const buckets = Math.min(days, 7);
      const size = days / buckets;
      const ranges = Array.from({ length: buckets }, (_, k) => ({ from: Math.round(now - (buckets - k) * size * DAY), to: Math.round(now - (buckets - k - 1) * size * DAY) }));
      const rows = await inBatches(ranges, 4, async (r) => {
        const u = await e.api.usage.apps(r.from, r.to, { net: 'mobile' });
        const hit = u.apps.find((a) => String(a.label).toLowerCase() === q || String(a.packageName).toLowerCase() === q) ?? u.apps.find((a) => String(a.label).toLowerCase().includes(q) || String(a.packageName).toLowerCase().includes(q));
        return { from: r.from, to: r.to, app: hit ? String(hit.label).slice(0, 40) : null, gb: hit ? r2(hit.gb) : 0, backgroundGb: hit ? r2(hit.bgGb) : 0 };
      });
      const found = rows.find((x) => x.app);
      if (!found) return { app: q, days, found: false };
      const half = Math.floor(rows.length / 2);
      const early = rows.slice(0, half).reduce((a, x) => a + x.gb, 0);
      const late = rows.slice(rows.length - half).reduce((a, x) => a + x.gb, 0);
      return {
        app: found.app,
        days,
        found: true,
        periodDays: r1(size),
        totalGb: r2(rows.reduce((a, x) => a + x.gb, 0)),
        series: rows.map((x) => ({ from: x.from, gb: x.gb, backgroundGb: x.backgroundGb })),
        trend: half >= 1 && early > 0.001 ? { changePct: r1(((late - early) / early) * 100), direction: late > early * 1.1 ? 'up' : late < early * 0.9 ? 'down' : 'flat' } : null,
      };
    }
    case 'get_measurement_health': {
      const m = e.measurement?.();
      if (!m) return { error: 'UNAVAILABLE' };
      const ageH = m.lastSyncAt ? Math.max(0, (now - m.lastSyncAt) / 3_600_000) : null;
      const issues: string[] = [];
      if (m.usageAccess === false) issues.push('Falta a permissão de acesso ao uso das apps.');
      if (m.backgroundActive === false) issues.push('A medição em segundo plano não está ativa.');
      if (m.lastSyncFailed) issues.push('A última sincronização falhou.');
      if (ageH === null) issues.push('Ainda não há sincronização.');
      else if (ageH > 24) issues.push('A última sincronização foi há mais de 24 h.');
      return { usageAccess: m.usageAccess, backgroundActive: m.backgroundActive ?? null, syncing: !!m.syncing, lastSyncAt: m.lastSyncAt, hoursSinceLastSync: ageH === null ? null : r1(ageH), healthy: issues.length === 0, issues };
    }
    case 'get_sms_charges': {
      // Só números já extraídos (chargedMt); nunca texto de SMS.
      const limit = intIn(input.limit, 10, 1, 20);
      const l = await e.api.records.list('all');
      const rows = [...l.records]
        .map((r) => ({ r, c: (r as { chargedMt?: number }).chargedMt }))
        .filter((x): x is { r: PackageRecord; c: number } => typeof x.c === 'number' && Number.isFinite(x.c) && x.c > 0)
        .sort((x, y) => y.r.activatedAt - x.r.activatedAt);
      return {
        count: rows.length,
        totalChargedMzn: Math.round(rows.reduce((a, x) => a + x.c, 0)),
        charges: rows.slice(0, limit).map(({ r, c }) => ({ packageId: r.packageId, name: e.packageName?.(r.packageId) ?? undefined, activatedAt: r.activatedAt, chargedMzn: r2(c), priceMzn: e.packagePrice?.(r.packageId) ?? undefined })),
      };
    }
    case 'propose_alert': {
      if (!isAlertKind(input.alert) || typeof input.enabled !== 'boolean') return { error: 'INVALID_INPUT: alert/enabled' };
      const out: Record<string, unknown> = { proposedSetting: 'alert', alert: input.alert, enabled: input.enabled };
      if (input.lowBalancePct !== undefined) out.lowBalancePct = intIn(input.lowBalancePct, 20, 5, 50);
      return out;
    }
    case 'propose_quiet_hours': {
      const ok = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23;
      if (!ok(input.startHour) || !ok(input.endHour)) return { error: 'INVALID_INPUT: startHour/endHour' };
      if (input.startHour === input.endHour) return { error: 'INVALID_INPUT: horas iguais' };
      return { proposedSetting: 'quiet', startHour: input.startHour, endHour: input.endHour };
    }
    case 'get_ideal_plan': {
      const p = await e.api.insights.ideal(e.operator as OperatorId);
      return {
        need: p.need ? { dailyGb: r2(p.need.dailyGb), weeklyGb: r2(p.need.weeklyGb), monthlyGb: r2(p.need.monthlyGb), basis: p.need.basis, samples: p.need.samples } : null,
        options: p.options.slice(0, 4).map((o) => ({ packageId: o.packageId, name: o.name, monthlyCost: Math.round(o.monthlyCost), monthlyWasteGb: r2(o.monthlyWasteGb), costPerUsedGb: r2(o.costPerUsedGb), tag: o.tag, savingsVsCurrent: o.savingsVsCurrent === null ? null : Math.round(o.savingsVsCurrent) })),
      };
    }
    case 'get_hourly_pattern': {
      const days = intIn(input.days, 14, 1, 90);
      const h = await e.api.usage.heatmap(now - days * DAY, now, { net: 'mobile' });
      const totals = (h.hourTotals ?? []).map((v) => Math.round(v));
      const top = totals.map((mb, hour) => ({ hour, mb })).sort((a, b) => b.mb - a.mb).slice(0, 3);
      return { days, timeZone: h.timeZone, hourTotalsMb: totals, topHours: top, peak: h.peak ? { day: h.peak.day, hour: h.peak.hour, mb: Math.round(h.peak.mb) } : null };
    }
    case 'propose_register_package': {
      const id = input.packageId;
      if (typeof id !== 'string' || !/^[\w.-]{1,64}$/.test(id)) return { error: 'INVALID_INPUT: packageId' };
      if (e.hasPackage && !e.hasPackage(id)) return { error: 'UNKNOWN_PACKAGE' };
      // NUNCA regista: só sinaliza; a UI pede confirmação ao utilizador.
      return { proposed: true, packageId: id, activatedAt: parseHint(input.activatedAtHint, now) };
    }
    case 'list_packages': {
      const l = e.listPackages?.();
      if (!l) return { error: 'UNAVAILABLE' };
      return { operator: e.operator, packages: l.slice(0, 30).map((p) => ({ packageId: p.packageId, name: String(p.name).slice(0, 50), priceMzn: Math.round(p.priceMzn), gb: r2(p.gb), validityDays: p.validityDays })) };
    }
    case 'get_usage_by_day': {
      const days = intIn(input.days, 7, 1, 30);
      if (e.api.usage.daily) {
        const d = await e.api.usage.daily(days);
        return { days: d.days, timeZone: d.timeZone, todayIsPartial: true, totalMobileGb: r2(d.totalMobileGb), byDay: d.byDay.map((x) => ({ day: x.day, mobileGb: r2(x.mobileGb), wifiGb: r2(x.wifiGb) })) };
      }
      // Fallback para ambientes/testes sem /v1/usage/daily: um overview por dia local, em pequenos lotes.
      let tz = e.timeZone || 'UTC';
      try { zoned(now, tz); } catch { tz = 'UTC'; }
      const today = localDayStart(now, tz);
      const ranges = Array.from({ length: days }, (_, k) => {
        const from = localDayStart(today - (days - 1 - k) * DAY + DAY / 2, tz);
        return { from, to: Math.min(now, localDayStart(from + DAY + DAY / 2, tz)), day: dayLabel(from + DAY / 2, tz) };
      });
      const rows = await inBatches(ranges, 5, async (r) => {
        const o = await e.api.usage.overview(r.from, r.to);
        return { day: r.day, mobileGb: r2(o.mobile.gb), wifiGb: r2(o.wifi.gb) };
      });
      return { days, timeZone: tz, todayIsPartial: true, totalMobileGb: r2(rows.reduce((a, x) => a + x.mobileGb, 0)), byDay: rows };
    }
    case 'get_insights': {
      const l = await e.api.insights.list();
      const clip = (v: unknown, n: number) => String(v ?? '').slice(0, n);
      return { insights: (l.insights ?? []).slice(0, 8).map((i) => ({ title: clip(i.title, 80), body: clip(i.body, 220), kind: i.kind })) };
    }
    case 'get_package_forecast': {
      const l = await e.api.records.list('active');
      const a = [...l.records].filter((r) => r.status === 'active').sort((x, y) => y.activatedAt - x.activatedAt)[0];
      if (!a) return { active: null };
      const o = await e.api.usage.overview(now - 7 * DAY, now);
      const avg = o.mobile.gb / 7;
      const daysLeft = a.expiresAt ? Math.max(0, (a.expiresAt - now) / DAY) : null;
      const daysUntilEmpty = avg > 0.001 ? a.freeGb / avg : null;
      const projectedUseGb = daysLeft === null ? null : avg * daysLeft;
      return {
        package: rec(e, a),
        remainingGb: r2(a.freeGb),
        daysUntilExpiry: daysLeft === null ? null : r1(daysLeft),
        avgMobileGbPerDay7d: r2(avg),
        daysUntilEmptyAtThisRate: daysUntilEmpty === null ? null : r1(daysUntilEmpty),
        willRunOutBeforeExpiry: daysUntilEmpty !== null && daysLeft !== null ? daysUntilEmpty < daysLeft : null,
        projectedLossGb: projectedUseGb === null ? null : r2(Math.max(0, a.freeGb - projectedUseGb)),
        projectedShortfallGb: projectedUseGb === null ? null : r2(Math.max(0, projectedUseGb - a.freeGb)),
      };
    }
    case 'get_habits': {
      const [h, a] = await Promise.all([e.api.usage.heatmap(now - 14 * DAY, now, { net: 'mobile' }), e.api.usage.apps(now - 7 * DAY, now, { net: 'mobile' })]);
      const hours = (h.hourTotals ?? []).map((v) => Math.round(v));
      const totalMb = hours.reduce((x, y) => x + y, 0);
      const days = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
      const dayMb = (h.mb ?? []).map((row) => Math.round(row.reduce((x, y) => x + y, 0)));
      const peakHour = hours.indexOf(Math.max(0, ...hours));
      const peakDay = dayMb.indexOf(Math.max(0, ...dayMb));
      const nightMb = hours.slice(0, 6).reduce((x, y) => x + y, 0);
      return {
        windowDays: 14,
        timeZone: h.timeZone,
        avgMobileGbPerDay: r2(totalMb / 1024 / 14),
        peakHour: totalMb > 0 ? peakHour : null,
        busiestWeekday: totalMb > 0 ? days[peakDay] : null,
        weekdayMb: Object.fromEntries(days.map((d, i) => [d, dayMb[i] ?? 0])),
        nightSharePct: totalMb > 0 ? r1((nightMb / totalMb) * 100) : null,
        backgroundSharePct: a.totalGb > 0 ? r1((a.backgroundGb / a.totalGb) * 100) : null,
        topApps7d: a.apps.slice(0, 4).map((x) => ({ app: String(x.label).slice(0, 40), sharePct: r1(x.share * 100), gb: r2(x.gb) })),
      };
    }
    case 'compare_periods': {
      const days = intIn(input.days, 7, 1, 30);
      const [cur, prev] = await Promise.all([e.api.usage.overview(now - days * DAY, now), e.api.usage.overview(now - 2 * days * DAY, now - days * DAY)]);
      const c = cur.mobile.gb;
      const p = prev.mobile.gb;
      return {
        days,
        currentMobileGb: r2(c),
        previousMobileGb: r2(p),
        diffGb: r2(c - p),
        changePct: p > 0.001 ? r1(((c - p) / p) * 100) : null,
        currentWifiGb: r2(cur.wifi.gb),
        previousWifiGb: r2(prev.wifi.gb),
      };
    }
    case 'open_screen': {
      // NUNCA navega: só sugere; a UI mostra um botão que o utilizador toca.
      if (!isScreen(input.screen)) return { error: 'UNKNOWN_SCREEN' };
      const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 100) : '';
      return reason ? { suggested: true, screen: input.screen, reason } : { suggested: true, screen: input.screen };
    }
    default:
      return { error: 'UNKNOWN_TOOL' };
  }
}

/** Executa uma tool e devolve sempre uma string JSON ≤ 8 KB. Nunca lança. */
export async function executeTool(name: string, input: unknown, env: ToolEnv): Promise<string> {
  try {
    const inp = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    return fit(await run(name, inp, env));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'falhou';
    return fit({ error: 'TOOL_FAILED', message: msg.slice(0, 120) });
  }
}

/** Resultado de propose_register_package interpretado (null se não for uma proposta válida). */
export function parseProposal(resultJson: string): { packageId: string; activatedAt: number | null } | null {
  try {
    const o = JSON.parse(resultJson) as { proposed?: boolean; packageId?: string; activatedAt?: number | null };
    return o.proposed === true && typeof o.packageId === 'string' ? { packageId: o.packageId, activatedAt: typeof o.activatedAt === 'number' ? o.activatedAt : null } : null;
  } catch {
    return null;
  }
}

/** Resultado de propose_alert / propose_quiet_hours interpretado (null se inválido). */
export function parseSettingsProposal(resultJson: string): SettingsProposal | null {
  try {
    const o = JSON.parse(resultJson) as Record<string, unknown>;
    if (o.proposedSetting === 'alert' && isAlertKind(o.alert) && typeof o.enabled === 'boolean') {
      return typeof o.lowBalancePct === 'number' ? { kind: 'alert', alert: o.alert, enabled: o.enabled, lowBalancePct: o.lowBalancePct } : { kind: 'alert', alert: o.alert, enabled: o.enabled };
    }
    if (o.proposedSetting === 'quiet' && typeof o.startHour === 'number' && typeof o.endHour === 'number') return { kind: 'quiet', startHour: o.startHour, endHour: o.endHour };
    return null;
  } catch {
    return null;
  }
}

/** Resultado de open_screen interpretado (null se não for uma sugestão válida). */
export function parseSuggestedScreen(resultJson: string): { screen: SuggestedScreen; reason?: string } | null {
  try {
    const o = JSON.parse(resultJson) as { suggested?: boolean; screen?: unknown; reason?: unknown };
    if (o.suggested !== true || !isScreen(o.screen)) return null;
    return typeof o.reason === 'string' && o.reason ? { screen: o.screen, reason: o.reason } : { screen: o.screen };
  } catch {
    return null;
  }
}
