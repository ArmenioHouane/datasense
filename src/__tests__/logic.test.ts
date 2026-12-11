import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectOperators, normalizeMzPhone, operatorOfSim } from '../native/operator';
import { parseUssdBalance } from '../native/ussd';
import { inQuietHours, nextWeeklySummary, planAlerts, shouldWarnLowBalance, snoozeTime, type AlertInput } from '../native/alerts';
import { fmt, formatGb, timeLeft, volume, initials } from '../domain/format';
import type { DataPackage } from '../api/types';
import CATALOG from './fixtures/catalog.json';

const T = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test('operadora: MCC/MNC de Moçambique e nome', () => {
  assert.equal(operatorOfSim({ mcc: '643', mnc: '04', carrierName: null, displayName: null }), 'vodacom');
  assert.equal(operatorOfSim({ mcc: '643', mnc: '3', carrierName: null, displayName: null }), 'movitel');
  assert.equal(operatorOfSim({ mcc: '643', mnc: '01', carrierName: 'mCel', displayName: null }), 'tmcel');
  assert.equal(operatorOfSim({ mcc: null, mnc: null, carrierName: 'Vodacom MZ', displayName: null }), 'vodacom');
  assert.equal(operatorOfSim({ mcc: '268', mnc: '01', carrierName: 'Outra', displayName: null }), null);
  const s = detectOperators([{ subscriptionId: 7, slot: 2, carrierName: 'Tmcel', displayName: null, mcc: '643', mnc: '01', number: null, isDataDefault: false }, { subscriptionId: 3, slot: 1, carrierName: 'Vodacom', displayName: null, mcc: '643', mnc: '04', number: '+258841234567', isDataDefault: true }]);
  assert.deepEqual(s.map((x) => [x.slot, x.operator]), [[1, 'vodacom'], [2, 'tmcel']]);
  assert.equal(normalizeMzPhone(s[0]!.number), '84 123 4567');
  assert.equal(normalizeMzPhone('00258 86 987 6543'), '86 987 6543');
  assert.equal(normalizeMzPhone('841234567'), '84 123 4567');
  assert.equal(normalizeMzPhone('+27 82 123 4567'), null);
  assert.equal(normalizeMzPhone(null), null);
});

test('USSD/SMS de saldo: GB/MB, bónus, validade, textos sem saldo', () => {
  const a = parseUssdBalance('Tem 2,70GB de dados validos ate 10/12/2026 23:59. Saldo: 15MT');
  assert.equal(a!.gb, 2.7);
  assert.deepEqual(a!.validUntil, { day: 10, month: 12, year: 2026, hour: 23, minute: 59 });
  assert.equal(parseUssdBalance('Saldo dados: 1024 MB + bonus 512MB')!.gb, 1.5);
  assert.equal(parseUssdBalance('O seu saldo é 50 MT'), null);
});

test('formatação pt-MZ', () => {
  assert.equal(fmt(1020), '1\u00A0020');
  assert.equal(formatGb(2.7), '2,70 GB');
  assert.equal(formatGb(0.62), '635 MB');
  assert.equal(formatGb(2.7, { unit: 'mb', decimals: 2 }), '2\u00A0765 MB');
  const pk = (id: string) => (CATALOG.packages as DataPackage[]).find((p) => p.id === id)!;
  assert.deepEqual(volume(pk('v-diario20')), { value: '680', unit: 'MB' });
  assert.deepEqual(volume(pk('v-semanal200')), { value: '6,50', unit: 'GB' });
  assert.deepEqual(volume(pk('v-mensal3000')), { value: '100', unit: 'GB' }, 'como anunciado pela Vodacom');
  assert.deepEqual(volume(pk('t-maxcontrole35')), { value: '35', unit: 'GB' });
  assert.equal(timeLeft(3 * 3_600_000 + 18 * 60000), 'Faltam 3 h 18 min');
  assert.equal(initials('  '), '?');
});

const base = (over: Partial<AlertInput> = {}): AlertInput => ({
  now: T(2026, 12, 10, 20, 41),
  pkg: { name: 'Semanal 200', expiresAt: T(2026, 12, 10, 23, 59), freeGb: 2.7, totalGb: 6.5, price: 200 },
  prefs: { h24: true, h3: true, suggest: true, weekly: true, quiet: true, renew: true },
  notificationsAllowed: true,
  ...over,
});

test('alertas: plano, silêncio, deduplicação, sem permissão', () => {
  const p = planAlerts(base());
  assert.deepEqual(p.map((a) => a.id), ['expiry-3h', 'weekly']);
  assert.equal(p[0]!.title, '2,70 GB expiram às 23:59');
  const q = planAlerts(base({ now: T(2026, 12, 10, 21), pkg: { name: 'S', expiresAt: T(2026, 12, 17, 1, 30), freeGb: 6.5, totalGb: 6.5, price: 200 } }));
  assert.equal(q.find((a) => a.id === 'expiry-24h')!.at, T(2026, 12, 15, 22, 59));
  assert.deepEqual(planAlerts(base({ notificationsAllowed: false })), []);
  assert.equal(inQuietHours(T(2026, 12, 10, 6, 59), [23, 7]), true);
  assert.equal(nextWeeklySummary(T(2026, 12, 13, 19, 0)), T(2026, 12, 20, 19));
  assert.equal(snoozeTime(T(2026, 12, 10, 22, 30)), T(2026, 12, 10, 23, 30));
  assert.equal(shouldWarnLowBalance(1.2, 6.5, 20, null, 0), true);
});
