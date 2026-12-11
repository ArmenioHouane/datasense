import { formatGb, hhmm, relativeDay, DAY, HOUR } from '../domain/format';

export type AlertPrefs = { h24: boolean; h3: boolean; suggest: boolean; weekly: boolean; quiet: boolean; renew: boolean };

export type AlertInput = {
  now: number;
  pkg: { name: string; expiresAt: number | null; freeGb: number; totalGb: number; price: number } | null;
  prefs: AlertPrefs;
  notificationsAllowed: boolean;
  quietHours?: [number, number];
};

export type AlertId = 'expiry-24h' | 'expiry-3h' | 'renew' | 'weekly';
export type PlannedAlert = { id: AlertId; at: number; channel: 'expiry' | 'summary'; category: 'expiry' | null; title: string; body: string; url: string };

export function inQuietHours(t: number, [start, end]: [number, number]): boolean {
  const h = new Date(t).getHours() + new Date(t).getMinutes() / 60;
  return start < end ? h >= start && h < end : h >= start || h < end;
}

function quietWindowStart(t: number, [start]: [number, number]): number {
  const s = new Date(t);
  s.setHours(start, 0, 0, 0);
  if (s.getTime() > t) s.setDate(s.getDate() - 1);
  return s.getTime();
}

export function nextWeeklySummary(now: number): number {
  const d = new Date(now);
  d.setHours(19, 0, 0, 0);
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  if (d.getTime() <= now) d.setDate(d.getDate() + 7);
  return d.getTime();
}

/** Plano determinístico de notificações locais (silêncio, deduplicação, nada no passado). */
export function planAlerts(input: AlertInput): PlannedAlert[] {
  const { now, pkg, prefs } = input;
  if (!input.notificationsAllowed) return [];
  const quiet: [number, number] = input.quietHours ?? [23, 7];
  const out: PlannedAlert[] = [];
  if (pkg && pkg.expiresAt && pkg.freeGb > 0.05) {
    const exp = pkg.expiresAt;
    const free = formatGb(pkg.freeGb);
    const mzn = Math.round((pkg.freeGb / pkg.totalGb) * pkg.price);
    const at = hhmm(exp);
    if (prefs.h24) out.push({ id: 'expiry-24h', at: exp - 24 * HOUR, channel: 'expiry', category: 'expiry', title: `${pkg.name} expira amanhã às ${at}`, body: `Tens ${free} por usar (≈ ${mzn} MZN).`, url: 'datasense://home' });
    if (prefs.h3) out.push({ id: 'expiry-3h', at: exp - 3 * HOUR, channel: 'expiry', category: 'expiry', title: `${free} expiram às ${at}`, body: prefs.suggest ? `Equivale a ${mzn} MZN. Toca para ver como aproveitar.` : `Equivale a ${mzn} MZN.`, url: 'datasense://home' });
    if (prefs.renew) out.push({ id: 'renew', at: exp - 6 * HOUR, channel: 'summary', category: null, title: 'Renovação inteligente', body: `O teu ${pkg.name} acaba ${relativeDay(exp, now)}. Vê o pacote ideal para o teu ritmo.`, url: 'datasense://insights/ideal' });
  }
  if (prefs.weekly) out.push({ id: 'weekly', at: nextWeeklySummary(now), channel: 'summary', category: null, title: 'Resumo semanal pronto', body: 'Consumo, custo por GB e insights da semana.', url: 'datasense://insights' });
  const adjusted = out
    .map((a) => (!prefs.quiet || !inQuietHours(a.at, quiet) ? a : { ...a, at: quietWindowStart(a.at, quiet) - 60_000 }))
    .filter((a) => a.at > now && (!pkg?.expiresAt || a.channel !== 'expiry' || a.at < pkg.expiresAt));
  const e24 = adjusted.find((a) => a.id === 'expiry-24h');
  const e3 = adjusted.find((a) => a.id === 'expiry-3h');
  const result = e24 && e3 && Math.abs(e24.at - e3.at) < 30 * 60_000 ? adjusted.filter((a) => a !== e24) : adjusted;
  return result.sort((a, b) => a.at - b.at);
}

export function snoozeTime(now: number): number {
  const d = new Date(now);
  d.setHours(22, 0, 0, 0);
  return d.getTime() > now ? d.getTime() : now + HOUR;
}

export function shouldWarnLowBalance(freeGb: number, totalGb: number, pct: number, lastWarnedAt: number | null, now: number): boolean {
  if (totalGb <= 0 || freeGb <= 0 || freeGb / totalGb > pct / 100) return false;
  return lastWarnedAt == null || now - lastWarnedAt > DAY;
}
