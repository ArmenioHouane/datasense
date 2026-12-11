import type { DataPackage } from '@/api/types';

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const WEEKDAY = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const WEEKDAY_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const MONTH = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Número em pt-MZ: vírgula decimal, espaço como separador de milhares. */
export function fmt(n: number, decimals = 0): string {
  const fixed = Math.abs(n).toFixed(decimals);
  const [int, dec] = fixed.split('.');
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  return (n < 0 && Number(fixed) !== 0 ? '−' : '') + grouped + (dec ? ',' + dec : '');
}

/**
 * Lê um volume escrito pelo utilizador e devolve GB: «2,5», «2.5 GB», «800 MB», «512 KB»,
 * «536870912 bytes». Sem unidade, assume GB. null se não for um valor válido.
 */
export function parseVolumeInput(text: string): number | null {
  const m = text.trim().toLowerCase().match(/^(\d{1,3}(?:[ .\u00a0]\d{3})+|\d+(?:[.,]\d+)?)\s*(gigabytes?|gbytes?|gbs?|gigas?|g|megabytes?|mbytes?|mbs?|megas?|m|kilobytes?|kbytes?|kbs?|k|bytes?|b)?$/);
  if (!m) return null;
  const unit = m[2] ?? 'gb';
  const raw = m[1]!;
  const grouped = /^\d{1,3}([ .\u00a0]\d{3})+$/.test(raw);
  const small = /^[mkb]/.test(unit);
  const n = grouped && (small || /[ \u00a0]/.test(raw)) ? Number(raw.replace(/[ .\u00a0]/g, '')) : Number(raw.replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return null;
  const perUnit = /^g/.test(unit) ? 1 : /^m/.test(unit) ? 1 / 1024 : /^k/.test(unit) ? 1 / 1024 ** 2 : 1 / 1024 ** 3;
  return n * perUnit;
}

export type UnitPrefs = { unit: 'auto' | 'mb'; decimals: 1 | 2 };
const DEFAULT_UNITS: UnitPrefs = { unit: 'auto', decimals: 2 };

export function formatGb(gb: number, prefs: UnitPrefs = DEFAULT_UNITS): string {
  if (prefs.unit === 'mb' || gb < 1) return fmt(Math.round(gb * 1024)) + ' MB';
  return fmt(gb, prefs.decimals === 1 || gb >= 10 ? 1 : 2) + ' GB';
}

export function volume(p: DataPackage): { value: string; unit: 'MB' | 'GB' } {
  const label = p.volumeLabel?.match(/^([\d.,\s]+)\s*(MB|GB)$/);
  if (label) return { value: label[1]!.trim(), unit: label[2] as 'MB' | 'GB' };
  if (p.mb != null && p.mb < 1000) return { value: fmt(p.mb), unit: 'MB' };
  const rounded = Math.round(p.gb * 10) === p.gb * 10;
  return { value: fmt(p.gb, p.gb % 1 ? (rounded ? 1 : 2) : 0), unit: 'GB' };
}

export const volumeLabel = (p: DataPackage) => `${volume(p).value} ${volume(p).unit}`;

export function validity(p: DataPackage): string {
  if (p.unlimitedValidity) return 'Sem validade';
  if (p.hours) return `${p.hours} ${p.hours > 1 ? 'horas' : 'hora'}`;
  return p.days === 1 ? '1 dia' : `${p.days} dias`;
}

export const pricePerGb = (p: DataPackage) => fmt(p.price / p.gb, 2);

export function expiresAt(p: DataPackage, activatedAt: number): number | null {
  if (p.unlimitedValidity) return null;
  return activatedAt + (p.hours ? p.hours * HOUR : (p.days ?? 0) * DAY);
}

export function hhmm(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** “Qui, 10 dez · 23:59” */
export function dateTime(t: number): string {
  const d = new Date(t);
  return `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]} · ${hhmm(t)}`;
}

export function shortDate(t: number): string {
  const d = new Date(t);
  return `${d.getDate()} ${MONTH[d.getMonth()]}`;
}

/** “hoje 23:59”, “ontem 08:10”, “3 dez 23:59” */
export function relativeDay(t: number, ref = Date.now()): string {
  const a = new Date(ref);
  a.setHours(0, 0, 0, 0);
  const b = new Date(t);
  b.setHours(0, 0, 0, 0);
  const k = Math.round((b.getTime() - a.getTime()) / DAY);
  const day = k === 0 ? 'hoje' : k === -1 ? 'ontem' : k === 1 ? 'amanhã' : shortDate(t);
  return `${day} ${hhmm(t)}`;
}

/** “há 5 min”, “há 2 h”, “há 3 d” */
export function ago(t: number, ref = Date.now()): string {
  const m = Math.max(0, Math.round((ref - t) / 60000));
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  if (m < 1440) return `há ${Math.round(m / 60)} h`;
  return `há ${Math.round(m / 1440)} d`;
}

export function timeLeft(ms: number): string {
  if (ms <= 0) return 'Já expirou';
  const m = Math.round(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  return ('Faltam ' + (d ? `${d} d ` : '') + (h ? `${h} h ` : '') + (d ? '' : `${mm} min`)).trim();
}

export function countdown(ms: number, withSeconds: boolean): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return withSeconds ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${h}:${String(m).padStart(2, '0')}`;
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
}

/** Início do dia local. */
export function startOfDay(t = Date.now()): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
