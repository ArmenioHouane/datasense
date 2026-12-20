import { OPERATORS, PACKAGES, type DataPackage, type OperatorId } from './catalog.ts';
import { DAY, round, summarize, type RecordView } from './packages.ts';
import { fmt, gbText, localParts, monthKey, monthLabel } from './time.ts';

export type UsageRow = { hour: number; package_name: string; label: string; fg_bytes: number; bg_bytes: number };
const GB = 1024 ** 3;

/* ---------------- Necessidade diária ---------------- */

export type Need = { dailyGb: number; weeklyGb: number; monthlyGb: number; basis: 'device' | 'records'; samples: number };

/**
 * Estima o consumo diário. Prefere o medido no dispositivo (≥ 7 dias com dados nos últimos 28);
 * senão usa os pacotes expirados (GB usados ÷ dias de validade). null se não houver dados suficientes.
 */
export function estimateNeed(views: RecordView[], usage: UsageRow[], now: number, tz: string): Need | null {
  const from = now - 28 * DAY;
  const byDay = new Map<string, number>();
  for (const u of usage) {
    if (u.hour < from || u.hour >= now) continue;
    const p = localParts(u.hour, tz);
    const k = `${p.year}-${p.month}-${p.day}`;
    byDay.set(k, (byDay.get(k) ?? 0) + (u.fg_bytes + u.bg_bytes) / GB);
  }
  if (byDay.size >= 7) {
    const daily = [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size;
    return mk(daily, 'device', byDay.size);
  }
  const done = views.filter((v) => v.status === 'expired').slice(-6);
  if (done.length) {
    let gb = 0;
    let days = 0;
    for (const v of done) {
      const p = PACKAGES.get(v.packageId)!;
      if (p.unlimitedValidity) continue;
      gb += v.usedGb;
      days += p.hours ? p.hours / 24 : p.days!;
    }
    if (days) return mk(gb / days, 'records', done.length);
  }
  // Sem 7 dias nem pacotes expirados: usa os dias já medidos ou os pacotes ativos com consumo.
  const measuredGb = [...byDay.values()].reduce((a, b) => a + b, 0);
  if (byDay.size >= 1 && measuredGb > 0.01) {
    return mk(measuredGb / byDay.size, 'device', byDay.size);
  }
  const activeUsed = views.filter((v) => v.status === 'active' && !PACKAGES.get(v.packageId)?.unlimitedValidity && v.usedGb > 0.01);
  if (!activeUsed.length) return null;
  let gb = 0;
  let days = 0;
  for (const v of activeUsed) {
    const p = PACKAGES.get(v.packageId)!;
    const maxDays = p.hours ? p.hours / 24 : p.days!;
    const elapsed = Math.min(maxDays, Math.max(1, (now - v.activatedAt) / DAY));
    gb += v.usedGb;
    days += elapsed;
  }
  return days ? mk(gb / days, 'records', activeUsed.length) : null;
}

function mk(daily: number, basis: Need['basis'], samples: number): Need {
  return { dailyGb: round(daily), weeklyGb: round(daily * 7, 2), monthlyGb: round(daily * 30, 2), basis, samples };
}

/* ---------------- Pacote ideal ---------------- */

export type PlanOption = {
  packageId: string;
  name: string;
  topUp: { packageId: string; name: string } | null;
  monthlyCost: number;
  monthlyWasteGb: number;
  costPerUsedGb: number;
  tag: 'best' | 'current' | 'waste' | 'ok';
  savingsVsCurrent: number | null;
};

const periodDays = (p: DataPackage) => (p.hours ? p.hours / 24 : p.days!);

/**
 * Para cada pacote com validade (exceto “Hora”): custo mensal para cobrir a necessidade,
 * completando cada período com o pacote mais barato que cubra a falta.
 */
export function idealPlans(op: OperatorId, need: Need, currentPackageId: string | null): PlanOption[] {
  // Só pacotes de uso geral à venda (sem ofertas sociais restritas a apps, pós-pago ou retirados).
  const pool = [...PACKAGES.values()].filter((p) => p.operator === op && !p.unlimitedValidity && !p.apps && p.plan === 'prepaid' && !p.retired);
  const base = pool.filter((p) => !p.hours);
  const opts: Omit<PlanOption, 'tag' | 'savingsVsCurrent'>[] = [];
  for (const p of base) {
    const d = periodDays(p);
    const perPeriod = need.dailyGb * d;
    const periods = 30 / d;
    const shortage = perPeriod - p.gb;
    let cost = p.price;
    let topUp: DataPackage | null = null;
    if (shortage > 0.01) {
      topUp = pool.filter((t) => t.gb >= shortage && periodDays(t) <= d).sort((a, b) => a.price - b.price)[0] ?? null;
      if (!topUp) continue;
      cost += topUp.price;
    }
    const monthly = cost * periods;
    const capacity = (p.gb + (topUp?.gb ?? 0)) * periods;
    opts.push({
      packageId: p.id,
      name: p.name,
      topUp: topUp ? { packageId: topUp.id, name: topUp.name } : null,
      monthlyCost: round(monthly, 0),
      monthlyWasteGb: round(Math.max(0, capacity - need.monthlyGb), 1),
      costPerUsedGb: round(monthly / Math.max(need.monthlyGb, 0.01), 2),
    });
  }
  opts.sort((a, b) => a.monthlyCost - b.monthlyCost);
  const current = opts.find((o) => o.packageId === currentPackageId) ?? null;
  const best = opts[0];
  const pick = [best, current, ...opts.slice(1)].filter((o, i, a) => o && a.indexOf(o) === i).slice(0, 4) as typeof opts;
  return pick.map((o) => ({
    ...o,
    tag: o === best ? 'best' : o === current ? 'current' : o.monthlyWasteGb > need.monthlyGb * 0.5 ? 'waste' : 'ok',
    savingsVsCurrent: current ? round(current.monthlyCost - o.monthlyCost, 0) : null,
  }));
}

/* ---------------- Consumo agregado ---------------- */

export type AppTotal = { packageName: string; label: string; fgGb: number; bgGb: number; gb: number };

export function appTotals(usage: UsageRow[], from: number, to: number): AppTotal[] {
  const m = new Map<string, AppTotal>();
  for (const u of usage) {
    if (u.hour < from || u.hour >= to) continue;
    const a = m.get(u.package_name) ?? { packageName: u.package_name, label: u.label, fgGb: 0, bgGb: 0, gb: 0 };
    a.fgGb += u.fg_bytes / GB;
    a.bgGb += u.bg_bytes / GB;
    a.gb = a.fgGb + a.bgGb;
    m.set(u.package_name, a);
  }
  return [...m.values()].map((a) => ({ ...a, fgGb: round(a.fgGb, 4), bgGb: round(a.bgGb, 4), gb: round(a.gb, 4) })).sort((a, b) => b.gb - a.gb);
}

/** Mapa 7×24 (linha 0 = segunda) em MB, no fuso do utilizador. */
export function heatmap(usage: UsageRow[], from: number, to: number, tz: string, packageName?: string, backgroundOnly = false) {
  const mb = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const u of usage) {
    if (u.hour < from || u.hour >= to || (packageName && u.package_name !== packageName)) continue;
    const p = localParts(u.hour, tz);
    mb[p.weekday]![p.hour]! += (backgroundOnly ? u.bg_bytes : u.fg_bytes + u.bg_bytes) / 1024 / 1024;
  }
  let peak = { day: 0, hour: 0, mb: 0 };
  const hourTotals = Array<number>(24).fill(0);
  mb.forEach((row, d) =>
    row.forEach((v, h) => {
      hourTotals[h]! += v;
      if (v > peak.mb) peak = { day: d, hour: h, mb: v };
    }),
  );
  return { mb: mb.map((r) => r.map((v) => Math.round(v))), peak: { ...peak, mb: Math.round(peak.mb) }, hourTotals: hourTotals.map((v) => Math.round(v)) };
}

/* ---------------- Insights ---------------- */

export type Insight = { id: string; kind: 'alert' | 'saving' | 'usage'; tone: 'warning' | 'error' | 'tertiary' | 'teal' | 'success'; icon: string; title: string; body: string; at: number; target: string };

/** `hourly`: linhas por hora (para a análise de madrugada); `usage` pode ter linhas por dia. */
export function insights(views: RecordView[], usage: UsageRow[], now: number, tz: string, hourly: UsageRow[] = usage): Insight[] {
  const out: Insight[] = [];
  const active = views.filter((v) => v.status === 'active');
  for (const v of active) {
    if (v.expiresAt && v.expiresAt - now < DAY && v.freeGb > 0.05) {
      const h = Math.max(1, Math.round((v.expiresAt - now) / 3_600_000));
      out.push({ id: `expire-${v.id}`, kind: 'alert', tone: 'warning', icon: 'hourglass', title: `${gbText(v.freeGb)} expiram em ${h} h`, body: `≈ ${fmt(v.freeGb / v.boughtGb * v.priceMzn)} MZN do teu ${PACKAGES.get(v.packageId)!.name}`, at: now, target: 'Home' });
    }
  }
  const expired = views.filter((v) => v.status === 'expired').sort((a, b) => a.activatedAt - b.activatedAt);
  const last4 = expired.slice(-4);
  if (last4.length >= 2) {
    const avg = last4.reduce((s, v) => s + v.lostGb, 0) / last4.length;
    if (avg > 0.3) out.push({ id: 'waste', kind: 'saving', tone: 'tertiary', icon: 'savings', title: 'Estás a pagar por dados que não usas', body: `Média de ${gbText(avg)} perdidos nos últimos ${last4.length} pacotes.`, at: last4.at(-1)!.expiresAt ?? now, target: 'Ideal' });
  }
  const byMonth = new Map<string, RecordView[]>();
  for (const v of expired) {
    const k = monthKey(v.activatedAt, tz);
    byMonth.set(k, [...(byMonth.get(k) ?? []), v]);
  }
  const trend = [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-3)
    .map(([, vs]) => {
      const s = summarize(vs);
      return s.usedGb > 0 ? s.spent / s.usedGb : null;
    })
    .filter((x): x is number => x != null);
  if (trend.length >= 2 && trend.at(-1)! > trend[0]! * 1.03) {
    out.push({ id: 'cost-trend', kind: 'saving', tone: 'teal', icon: 'stats', title: 'Custo por GB a subir', body: trend.map((x) => fmt(x, 2)).join(' → ') + ' MZN', at: now, target: 'Packages' });
  }
  const week = appTotals(usage, now - 7 * DAY, now);
  const prev = new Map(appTotals(usage, now - 14 * DAY, now - 7 * DAY).map((a) => [a.packageName, a.gb]));
  const growth = week
    .map((a) => ({ a, before: prev.get(a.packageName) ?? 0 }))
    .filter(({ a, before }) => before > 0.05 && a.gb - before > 0.1 && a.gb / before >= 1.3)
    .sort((x, y) => y.a.gb - y.before - (x.a.gb - x.before))[0];
  if (growth) {
    const pct = Math.round((growth.a.gb / growth.before - 1) * 100);
    out.push({ id: `growth-${growth.a.packageName}`, kind: 'usage', tone: 'error', icon: 'trendUp', title: `${growth.a.label} subiu ${pct}%`, body: `+${gbText(growth.a.gb - growth.before)} face à semana anterior`, at: now, target: `App:${growth.a.packageName}` });
  }
  let night = 0;
  const nightApps = new Map<string, number>();
  for (const u of hourly) {
    if (u.hour < now - 7 * DAY || u.hour >= now) continue;
    if (localParts(u.hour, tz).hour < 6) {
      const b = u.fg_bytes + u.bg_bytes;
      night += b;
      nightApps.set(u.label, (nightApps.get(u.label) ?? 0) + b);
    }
  }
  if (night / 1024 / 1024 > 100) {
    const top = [...nightApps.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    out.push({ id: 'night', kind: 'usage', tone: 'tertiary', icon: 'moon', title: `${fmt(night / 1024 / 1024)} MB de madrugada`, body: `Sobretudo ${top}, entre as 0h e as 6h`, at: now, target: 'Behavior' });
  }

  habitInsights(out, active, usage, hourly, now, tz);
  return out;
}

const WEEKDAYS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
const HOUR_MS = 3_600_000;
const span = (h: number) => (h < 48 ? `${Math.max(1, Math.round(h))} h` : `${Math.round(h / 24)} dias`);

/** Esgotado, intacto, projeção do ritmo e hábitos (hora de pico, dia mais pesado, app dominante, 2.º plano). */
function habitInsights(out: Insight[], active: RecordView[], usage: UsageRow[], hourly: UsageRow[], now: number, tz: string): void {
  for (const v of active) {
    const name = PACKAGES.get(v.packageId)!.name;
    const elapsedH = Math.max(0, (now - v.activatedAt) / HOUR_MS);
    const remainingH = v.expiresAt ? (v.expiresAt - now) / HOUR_MS : null;
    if (v.boughtGb > 0 && v.freeGb <= 0.005 && v.usedGb >= v.boughtGb - 0.005) {
      out.push({ id: `depleted-${v.id}`, kind: 'alert', tone: 'error', icon: 'error', title: `${name} esgotado`, body: remainingH != null && remainingH > 0 ? `Os ${gbText(v.boughtGb)} acabaram ${span(remainingH)} antes de expirar. Renova para não ficares sem internet.` : `Os ${gbText(v.boughtGb)} acabaram. Renova para continuares ligado.`, at: now, target: 'Home' });
      continue;
    }
    if (v.usedGb <= Math.max(0.005, v.boughtGb * 0.01)) {
      out.push(elapsedH < 12
        ? { id: `fresh-${v.id}`, kind: 'usage', tone: 'success', icon: 'bulb', title: `${name} intacto`, body: `${gbText(v.boughtGb)} prontos a usar, ainda sem consumo.`, at: now, target: 'Home' }
        : { id: `idle-${v.id}`, kind: 'usage', tone: 'tertiary', icon: 'info', title: `Sem consumo há ${span(elapsedH)}`, body: 'Se já usaste dados, atualiza o saldo por SMS ou USSD para a app acompanhar o pacote.', at: now, target: 'Home' });
      continue;
    }
    if (elapsedH >= 6 && remainingH != null && remainingH > 0 && v.freeGb > 0.05) {
      const rate = v.usedGb / elapsedH;
      const hoursToEmpty = rate > 0 ? v.freeGb / rate : Infinity;
      if (hoursToEmpty < remainingH * 0.9) {
        out.push({ id: `pace-${v.id}`, kind: 'alert', tone: 'warning', icon: 'trendUp', title: `Ao teu ritmo, os dados acabam em ${span(hoursToEmpty)}`, body: `Faltam ${span(remainingH)} para expirar. Gastas ≈ ${gbText(rate * 24)} por dia.`, at: now, target: 'Home' });
      } else {
        const leftover = v.freeGb - rate * remainingH;
        const total = remainingH + elapsedH;
        if (leftover > v.boughtGb * 0.3 && elapsedH / total >= 0.25) {
          out.push({ id: `leftover-${v.id}`, kind: 'saving', tone: 'teal', icon: 'savings', title: `Vais deixar ≈ ${gbText(leftover)} por usar`, body: `Ao ritmo atual, o ${name} chega com folga. Aproveita antes de expirar.`, at: now, target: 'Home' });
        }
      }
    }
  }

  const week = appTotals(hourly, now - 7 * DAY, now);
  const total = week.reduce((s, a) => s + a.gb, 0);
  if (total > 0.2) {
    const top = week[0]!;
    if (top.gb / total >= 0.3) out.push({ id: `top-${top.packageName}`, kind: 'usage', tone: 'tertiary', icon: 'stats', title: `${top.label} é ${Math.round((top.gb / total) * 100)}% do teu consumo`, body: `${gbText(top.gb)} nos últimos 7 dias, de ${gbText(total)} no total.`, at: now, target: `App:${top.packageName}` });
    const bg = week.reduce((s, a) => s + a.bgGb, 0);
    if (bg > 0.1 && bg / total >= 0.3) out.push({ id: 'background', kind: 'usage', tone: 'warning', icon: 'sync', title: `${Math.round((bg / total) * 100)}% do consumo é em segundo plano`, body: `${gbText(bg)} gastos por apps que não estavas a usar. Limita-as nas definições do Android.`, at: now, target: 'Behavior' });
  }

  const h = heatmap(usage, now - 14 * DAY, now, tz);
  const peakHour = h.hourTotals.indexOf(Math.max(...h.hourTotals));
  const dayTotals = h.mb.map((row) => row.reduce((a, b) => a + b, 0));
  const peakDay = dayTotals.indexOf(Math.max(...dayTotals));
  if (h.hourTotals[peakHour]! > 100) {
    out.push({ id: 'habit-peak', kind: 'usage', tone: 'tertiary', icon: 'schedule', title: `Consomes mais por volta das ${peakHour}h`, body: `E o dia mais pesado é ${WEEKDAYS[peakDay]} (≈ ${gbText(dayTotals[peakDay]! / 1024)} nas últimas 2 semanas).`, at: now, target: 'Behavior' });
  }
}

/* ---------------- Gasto por mês ---------------- */

export function monthly(views: RecordView[], tz: string) {
  const m = new Map<string, RecordView[]>();
  for (const v of views) if (v.status !== 'replaced') m.set(monthKey(v.activatedAt, tz), [...(m.get(monthKey(v.activatedAt, tz)) ?? []), v]);
  return [...m.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, vs]) => {
      const s = summarize(vs);
      return { month: key, label: monthLabel(key), ...s, costPerUsedGb: s.usedGb > 0.01 ? round(s.spent / s.usedGb, 2) : null };
    });
}

/* ---------------- Perguntar ---------------- */

export type Answer = { text: string; calc: string | null; intent: string };

export function ask(question: string, ctx: { views: RecordView[]; usage: UsageRow[]; now: number; tz: string; operator: OperatorId }): Answer {
  const q = question.toLowerCase();
  const { views, usage, now, tz } = ctx;
  const months = monthly(views, tz);
  const need = estimateNeed(views, usage, now, tz);
  const hasActive = views.some((v) => v.status === 'active');
  const noData = (intent: string): Answer => ({
    intent,
    calc: null,
    text: hasActive
      ? 'Já tens pacote ativo, mas ainda sem consumo suficiente para calcular este resumo. Usa alguns megabytes ou cola o saldo da operadora por SMS.'
      : 'Ainda não tenho dados suficientes. Regista os teus pacotes e deixa o DataSense medir o consumo durante alguns dias.',
  });

  if (/acaba|termina|dura|at[eé] ao fim|chega/.test(q)) {
    const active = views.filter((v) => v.status === 'active').sort((a, b) => a.activatedAt - b.activatedAt)[0];
    if (!active) return { intent: 'forecast', calc: null, text: 'Não tens nenhum pacote ativo registado. Regista o teu pacote para calcular a projeção.' };
    const name = PACKAGES.get(active.packageId)?.name ?? active.packageId;
    const weekGb = usage.filter((u) => u.hour >= now - 7 * DAY && u.hour < now).reduce((s, u) => s + (u.fg_bytes + u.bg_bytes) / GB, 0);
    const rate = weekGb > 0.01 ? weekGb / 7 : need?.dailyGb ?? 0;
    const daysLeft = active.expiresAt ? Math.max(0, (active.expiresAt - now) / DAY) : null;
    if (rate <= 0.001) return noData('forecast');
    const daysToEmpty = active.freeGb / rate;
    const calc = `${fmt(active.freeGb, 2)} GB ÷ ${fmt(rate, 2)} GB/dia = ${fmt(daysToEmpty, 1)} dias`;
    if (daysLeft !== null && daysToEmpty < daysLeft) {
      return { intent: 'forecast', text: `Ao ritmo atual (**${gbText(rate)}/dia**), o **${name}** deve acabar em **~${fmt(daysToEmpty, 1)} dias** — antes de expirar (${fmt(daysLeft, 1)} dias restantes).`, calc };
    }
    const leftover = daysLeft !== null ? Math.max(0, active.freeGb - rate * daysLeft) : null;
    return {
      intent: 'forecast',
      text: leftover !== null && leftover > 0.05
        ? `Ao ritmo atual (**${gbText(rate)}/dia**), o **${name}** chega até ao fim da validade e devem sobrar **~${gbText(leftover)}**.`
        : `Ao ritmo atual (**${gbText(rate)}/dia**), o **${name}** deve durar **~${fmt(daysToEmpty, 1)} dias**.`,
      calc,
    };
  }
  if (/mais que antes|menos que antes|compara|evolu[cç][aã]o/.test(q)) {
    const curGb = usage.filter((u) => u.hour >= now - 7 * DAY && u.hour < now).reduce((s, u) => s + (u.fg_bytes + u.bg_bytes) / GB, 0);
    const prevGb = usage.filter((u) => u.hour >= now - 14 * DAY && u.hour < now - 7 * DAY).reduce((s, u) => s + (u.fg_bytes + u.bg_bytes) / GB, 0);
    if (curGb <= 0.001 && prevGb <= 0.001) return noData('compare');
    if (prevGb <= 0.001) return { intent: 'compare', text: `Nos últimos 7 dias usaste **${gbText(curGb)}** em dados móveis, mas ainda não há semana anterior para comparar.`, calc: `7 d: ${fmt(curGb, 2)} GB · anterior: 0 GB` };
    const diff = curGb - prevGb;
    const pct = Math.round((diff / prevGb) * 100);
    const dir = Math.abs(pct) < 5 ? 'praticamente o mesmo' : diff > 0 ? `**${pct}% mais**` : `**${Math.abs(pct)}% menos**`;
    return {
      intent: 'compare',
      text: `Nos últimos 7 dias consumiste ${dir} do que na semana anterior (**${gbText(curGb)}** vs. ${gbText(prevGb)}).`,
      calc: `(${fmt(curGb, 2)} − ${fmt(prevGb, 2)}) ÷ ${fmt(prevGb, 2)} = ${pct > 0 ? '+' : ''}${pct}%`,
    };
  }
  if (/medi[cç][aã]o|a funcionar|parou|sincron/.test(q)) {
    const last = usage.reduce((m, u) => Math.max(m, u.hour), 0);
    if (!last) return { intent: 'health', calc: null, text: 'Ainda não recebi medições de consumo. Confirma a permissão de **Acesso de utilização** em Definições › Privacidade.' };
    const ageH = Math.max(0, (now - last) / HOUR_MS);
    return {
      intent: 'health',
      text: ageH <= 24
        ? `Sim, a medição está ativa. A última leitura recebida foi há **${ageH < 1 ? 'menos de 1 h' : `${Math.round(ageH)} h`}**.`
        : `A última leitura foi há **${Math.round(ageH)} h**. Abre Definições › Medição em segundo plano para confirmar as permissões de bateria.`,
      calc: null,
    };
  }
  if (/gast|paguei|custo/.test(q) && /7 dias|semana/.test(q) && !/compr|recomenda|ideal/.test(q)) {
    const recent = views.filter((v) => v.status !== 'replaced' && v.activatedAt >= now - 7 * DAY);
    if (!recent.length) return noData('spend');
    const s = summarize(recent);
    const perGb = s.usedGb > 0.01 ? round(s.spent / s.usedGb, 2) : null;
    return {
      intent: 'spend',
      text: `Nos últimos 7 dias gastaste **${fmt(s.spent)} MZN** em ${s.count} ${s.count === 1 ? 'pacote' : 'pacotes'} e usaste **${gbText(s.usedGb)}**` + (perGb ? ` — **${fmt(perGb, 2)} MZN por GB** usado.` : '.'),
      calc: recent.map((v) => `${PACKAGES.get(v.packageId)?.name ?? v.packageId}: ${fmt(v.priceMzn)} MZN`).join(' + ') + (recent.length > 1 ? ` = ${fmt(s.spent)} MZN` : ''),
    };
  }
  if (/compr|preciso|recomenda|ideal|quanto (devo|preciso)|para (\d+|a|esta) semana|7 dias/.test(q)) {
    if (!need) return noData('need');
    const plans = idealPlans(ctx.operator, need, null);
    const best = plans[0];
    const prelim = need.basis === 'device' && need.samples < 7 ? ` (preliminar: ${need.samples} ${need.samples === 1 ? 'dia' : 'dias'})` : '';
    return {
      intent: 'need',
      text: `Para os próximos 7 dias deves precisar de **${gbText(need.weeklyGb)}**.` + (best ? ` Ao teu ritmo, a opção mais económica é **${best.name}${best.topUp ? ' + ' + best.topUp.name : ''}** (~${fmt(best.monthlyCost)} MZN/mês).` : ''),
      calc: `${fmt(need.dailyGb, 3)} GB/dia × 7 = ${fmt(need.weeklyGb, 2)} GB` + (need.basis === 'device' ? ` (medido em ${need.samples} ${need.samples === 1 ? 'dia' : 'dias'}${prelim ? ', preliminar' : ''})` : ` (média de ${need.samples} ${need.samples === 1 ? 'pacote' : 'pacotes'})`),
    };
  }
  if (/expir|perd|sobr|deixei/.test(q)) {
    const lost = views.filter((v) => v.lostGb > 0);
    if (!lost.length) return { intent: 'lost', calc: null, text: 'Boa notícia: nenhum pacote expirou com saldo por usar.' };
    const gb = lost.reduce((s, v) => s + v.lostGb, 0);
    const mzn = lost.reduce((s, v) => s + v.lostMzn, 0);
    return { intent: 'lost', text: `Deixaste expirar **${gbText(gb)}** em ${lost.length} ${lost.length === 1 ? 'pacote' : 'pacotes'} — cerca de **${fmt(mzn)} MZN**.`, calc: lost.map((v) => fmt(v.lostGb, 2)).join(' + ') + ` = ${fmt(gb, 2)} GB` };
  }
  if (/app|tiktok|youtube|whats|instagram|facebook/.test(q)) {
    const top = appTotals(usage, now - 30 * DAY, now);
    if (!top.length) return noData('topApp');
    const total = top.reduce((s, a) => s + a.gb, 0);
    const a = top[0]!;
    return { intent: 'topApp', text: `**${a.label}** é a app que mais gasta: ${gbText(a.gb)} nos últimos 30 dias (${Math.round((a.gb / total) * 100)}% do total).`, calc: `${fmt(a.gb, 2)} ÷ ${fmt(total, 2)} = ${Math.round((a.gb / total) * 100)}%` };
  }
  if (/m[eê]s|mensal|por m/.test(q) && !/novembro|outubro|dezembro/.test(q)) {
    if (!months.length) return noData('monthly');
    const recent = months.slice(-3);
    const avg = recent.reduce((s, m) => s + m.spent, 0) / recent.length;
    return { intent: 'monthly', text: `Gastas em média **${fmt(avg)} MZN por mês** em pacotes de internet (últimos ${recent.length} ${recent.length === 1 ? 'mês' : 'meses'}).`, calc: recent.map((m) => `${m.label}: ${fmt(m.spent)}`).join('\n') };
  }
  if (/gast|quanto|custo|novembro|outubro|dezembro/.test(q)) {
    if (!months.length) return noData('spend');
    const named = months.find((m) => q.includes(m.label.split(' ')[0]!.toLowerCase()));
    const m = named ?? months.at(-1)!;
    return {
      intent: 'spend',
      text: `Em ${m.label.split(' ')[0]!.toLowerCase()} gastaste **${fmt(m.spent)} MZN** em ${m.count} ${m.count === 1 ? 'pacote' : 'pacotes'} e usaste **${gbText(m.usedGb)}**` + (m.costPerUsedGb ? ` — **${fmt(m.costPerUsedGb, 2)} MZN por GB** usado.` : '.'),
      calc: m.costPerUsedGb ? `${fmt(m.spent)} ÷ ${fmt(m.usedGb, 2)} = ${fmt(m.costPerUsedGb, 2)}` : null,
    };
  }
  if (/saldo|resta|livre|ativo/.test(q)) {
    const a = views.filter((v) => v.status === 'active');
    if (!a.length) return { intent: 'balance', calc: null, text: 'Não tens nenhum pacote ativo registado.' };
    const free = a.reduce((s, v) => s + v.freeGb, 0);
    const calc = a.length === 1
      ? `${fmt(a[0]!.boughtGb, 2)} − ${fmt(a[0]!.usedGb, 2)} = ${fmt(free, 2)} GB`
      : a.map((v) => `${PACKAGES.get(v.packageId)?.name ?? v.packageId}: ${fmt(v.freeGb, 2)} GB`).join(' + ') + ` = ${fmt(free, 2)} GB`;
    return { intent: 'balance', text: `Tens **${gbText(free)}** livres em ${a.length} ${a.length === 1 ? 'pacote ativo' : 'pacotes ativos'}.`, calc };
  }
  return { intent: 'unknown', calc: null, text: 'Ainda não sei responder a isso. Experimenta: *quanto comprar para 7 dias*, *pacotes expirados*, *que app gasta mais* ou *gasto por mês*.' };
}

export function operatorName(op: OperatorId) {
  return OPERATORS.find((o) => o.id === op)!.name;
}
