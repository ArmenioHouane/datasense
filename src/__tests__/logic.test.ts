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

import { validateCatalog, mergeCatalog, isNewerOrEqual, loadRemoteCatalog, type RemoteCache } from '../api/remoteCatalog';
import type { Catalog } from '../api/types';

const BASE = CATALOG as unknown as Catalog;
const clone = (): Catalog => JSON.parse(JSON.stringify(BASE));

test('catálogo remoto: validação estrita', () => {
  assert.ok(validateCatalog(clone()));
  const bad = (f: (c: Catalog) => void) => { const c = clone(); f(c); return validateCatalog(c); };
  assert.equal(bad((c) => { c.packages[0]!.price = 0; }), null);
  assert.equal(bad((c) => { c.packages[0]!.gb = -1; }), null);
  assert.equal(bad((c) => { (c.packages[0] as any).price = '5'; }), null);
  assert.equal(bad((c) => { c.packages[1]!.id = c.packages[0]!.id; }), null);
  assert.equal(bad((c) => { (c.packages[0] as any).operator = 'x'; }), null);
  assert.equal(bad((c) => { c.packages = []; }), null);
  assert.equal(bad((c) => { c.packages = Array.from({ length: 501 }, (_, i) => ({ ...c.packages[0]!, id: 'v-' + i })); }), null);
  assert.equal(validateCatalog(null), null);
  assert.equal(validateCatalog({ version: '1' }), null);
});

test('catálogo remoto: versão e junção', () => {
  assert.ok(!isNewerOrEqual('2020-01-01', '2026-12-11'));
  assert.ok(isNewerOrEqual('2026-12-11', '2026-12-11'));
  const r = clone();
  r.version = '2027-01-01';
  const first = r.packages[0]!;
  first.price += 1;
  r.packages.push({ ...first, id: 'v-novo', name: 'Novo' });
  const gone = r.packages.splice(1, 1)[0]!;
  const full = mergeCatalog(BASE, r, false);
  assert.equal(full.packages.find((p) => p.id === first.id)!.price, first.price);
  assert.ok(full.packages.find((p) => p.id === 'v-novo'));
  assert.equal(full.packages.find((p) => p.id === gone.id)!.retired, true);
  const restricted = mergeCatalog(BASE, r, true);
  assert.ok(!restricted.packages.find((p) => p.id === 'v-novo'));
  assert.equal(restricted.packages.length, BASE.packages.length);
});

test('catálogo remoto: fetch com ETag, 1x/dia e falhas silenciosas', async () => {
  const good = clone();
  good.version = '2027-01-01';
  let store: RemoteCache | null = null;
  const calls: (HeadersInit | undefined)[] = [];
  let mode: 'ok' | '304' | 'bad' | 'throw' = 'ok';
  const fetchImpl = (async (_u: string, init?: RequestInit) => {
    calls.push(init?.headers);
    if (mode === 'throw') throw new Error('net');
    if (mode === '304') return new Response(null, { status: 304 });
    return new Response(mode === 'bad' ? '{"x":1}' : JSON.stringify(good), { status: 200, headers: { etag: '"v1"' } });
  }) as unknown as typeof fetch;
  let t = 1_000_000;
  const d = { url: 'https://x.test/c.json', load: async () => store, save: async (c: RemoteCache) => { store = c; }, fetchImpl, now: () => t };
  assert.equal(await loadRemoteCatalog({ ...d, url: 'http://x.test/c.json' }), null);
  assert.equal(await loadRemoteCatalog({ ...d, url: undefined }), null);
  assert.equal((await loadRemoteCatalog(d))!.version, '2027-01-01');
  assert.equal(calls.length, 1);
  await loadRemoteCatalog(d);
  assert.equal(calls.length, 1, 'dentro de 24 h não vai à rede');
  t += 25 * 3600 * 1000;
  mode = '304';
  assert.equal((await loadRemoteCatalog(d))!.version, '2027-01-01');
  assert.deepEqual(calls[1], { 'if-none-match': '"v1"' });
  t += 25 * 3600 * 1000;
  mode = 'bad';
  assert.equal((await loadRemoteCatalog(d))!.version, '2027-01-01', 'formato inválido → cache');
  mode = 'throw';
  assert.equal((await loadRemoteCatalog(d, { force: true }))!.version, '2027-01-01', 'rede em baixo → cache');
  store = null;
  assert.equal(await loadRemoteCatalog(d), null);
});
