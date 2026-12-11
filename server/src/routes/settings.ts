import { V } from '../http/validate.ts';
import { validTimeZone } from '../domain/time.ts';

export type Settings = {
  theme: 'light' | 'dark' | 'system';
  seed: 'blue' | 'green' | 'violet' | 'orange';
  brandFont: boolean;
  language: 'pt-MZ' | 'pt-PT' | 'en' | 'ts';
  unit: 'auto' | 'mb';
  decimals: 1 | 2;
  lowBalancePct: number;
  alerts: { h24: boolean; h3: boolean; suggest: boolean; pace: boolean; night: boolean; weekly: boolean; quiet: boolean; renew: boolean };
  quietStart: number;
  quietEnd: number;
  dualSim: boolean;
  simSlot: 1 | 2;
  shareAnonymousStats: boolean;
  timeZone: string;
};

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system', seed: 'blue', brandFont: false, language: 'pt-MZ', unit: 'auto', decimals: 2, lowBalancePct: 20,
  alerts: { h24: true, h3: true, suggest: true, pace: true, night: false, weekly: true, quiet: true, renew: true },
  quietStart: 23, quietEnd: 7, dualSim: false, simSlot: 1, shareAnonymousStats: false, timeZone: 'Africa/Maputo',
};

const ALERT_KEYS = Object.keys(DEFAULT_SETTINGS.alerts) as (keyof Settings['alerts'])[];

export function readSettings(json: string): Settings {
  let s: Partial<Settings> = {};
  try {
    s = JSON.parse(json) as Partial<Settings>;
  } catch {
    /* valores padrão */
  }
  return { ...DEFAULT_SETTINGS, ...s, alerts: { ...DEFAULT_SETTINGS.alerts, ...(s.alerts ?? {}) } };
}

/** Valida uma atualização parcial e devolve as definições completas fundidas. */
export function mergeSettings(current: Settings, body: unknown): Settings {
  const v = new V(body);
  const next: Settings = { ...current, alerts: { ...current.alerts } };
  const set = <K extends keyof Settings>(k: K, val: Settings[K] | undefined) => {
    if (val !== undefined) next[k] = val;
  };
  set('theme', v.oneOf('theme', ['light', 'dark', 'system'] as const, true));
  set('seed', v.oneOf('seed', ['blue', 'green', 'violet', 'orange'] as const, true));
  set('brandFont', v.bool('brandFont'));
  set('language', v.oneOf('language', ['pt-MZ', 'pt-PT', 'en', 'ts'] as const, true));
  set('unit', v.oneOf('unit', ['auto', 'mb'] as const, true));
  const dec = v.num('decimals', { optional: true, int: true, min: 1, max: 2 });
  if (dec !== undefined) next.decimals = dec as 1 | 2;
  const pct = v.num('lowBalancePct', { optional: true, int: true, min: 5, max: 50 });
  if (pct !== undefined) {
    if (pct % 5) v.error('lowBalancePct', 'Tem de ser múltiplo de 5');
    else next.lowBalancePct = pct;
  }
  set('quietStart', v.num('quietStart', { optional: true, int: true, min: 0, max: 23 }));
  set('quietEnd', v.num('quietEnd', { optional: true, int: true, min: 0, max: 23 }));
  set('dualSim', v.bool('dualSim'));
  const slot = v.num('simSlot', { optional: true, int: true, min: 1, max: 2 });
  if (slot !== undefined) next.simSlot = slot as 1 | 2;
  set('shareAnonymousStats', v.bool('shareAnonymousStats'));
  const tz = v.str('timeZone', { optional: true, max: 64 });
  if (tz !== undefined) {
    if (validTimeZone(tz)) next.timeZone = tz;
    else v.error('timeZone', 'Fuso horário inválido');
  }
  const alerts = v.obj('alerts');
  if (alerts) {
    for (const [k, val] of Object.entries(alerts)) {
      if (!ALERT_KEYS.includes(k as keyof Settings['alerts'])) v.error('alerts', `Alerta desconhecido: ${k}`);
      else if (typeof val !== 'boolean') v.error('alerts', `alerts.${k} tem de ser verdadeiro/falso`);
      else next.alerts[k as keyof Settings['alerts']] = val;
    }
  }
  v.done();
  return next;
}
