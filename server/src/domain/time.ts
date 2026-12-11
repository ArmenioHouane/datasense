/** Datas no fuso do utilizador (o servidor corre em UTC). */
export type LocalParts = { year: number; month: number; day: number; hour: number; weekday: number };

const cache = new Map<string, Intl.DateTimeFormat>();

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function localParts(t: number, tz: string): LocalParts {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', weekday: 'short' });
    cache.set(tz, f);
  }
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(t)) o[p.type] = p.value;
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(o.weekday!);
  return { year: +o.year!, month: +o.month!, day: +o.day!, hour: +o.hour! % 24, weekday: wd };
}

export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export function monthKey(t: number, tz: string): string {
  const p = localParts(t, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}`;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** Número pt-MZ (vírgula decimal). */
export function fmt(n: number, d = 0): string {
  const [i, f] = Math.abs(n).toFixed(d).split('.');
  return (n < 0 ? '−' : '') + i!.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0') + (f ? ',' + f : '');
}

export function gbText(gb: number): string {
  return gb < 1 ? `${fmt(Math.round(gb * 1024))} MB` : `${fmt(gb, gb >= 10 ? 1 : 2)} GB`;
}
