import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openDb } from '../server/src/db.ts';
import { ApiError, createClient, type TokenStore } from '../src/api/client.ts';
import { endpoints } from '../src/api/endpoints.ts';
import type { Tokens } from '../src/api/types.ts';
import { sha256, utf8, hex } from '../src/local/sha256.ts';
import * as localAuth from '../src/local/auth.ts';
import { createLocalServer, localConfig } from '../src/local/localServer.ts';

const H = 3_600_000;
const D = 24 * H;

function memTokens(): TokenStore {
  let v: Tokens | null = null;
  return { async get() { return v; }, async set(t) { v = t; } };
}

test('SHA-256 em JS puro igual ao node:crypto (vazio, curto, 55/56/64 bytes, longo, unicode)', () => {
  const samples = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'x'.repeat(1000), 'Moçambique — 84 123 4567 ✓'];
  for (const s of samples) assert.equal(hex(sha256(utf8(s))), createHash('sha256').update(s).digest('hex'), JSON.stringify(s.slice(0, 20)));
});

test('autenticação local: hash, verificação, regras da palavra-passe e tokens', async () => {
  const h = await localAuth.hashPassword('segura123');
  assert.match(h, /^local\$\d+\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(await localAuth.verifyPassword('segura123', h), true);
  assert.equal(await localAuth.verifyPassword('errada123', h), false);
  assert.equal(await localAuth.verifyPassword('segura123', 'lixo'), false);
  assert.notEqual(h, await localAuth.hashPassword('segura123'), 'o sal tem de variar');
  assert.ok(localAuth.passwordProblem('curta1'));
  assert.ok(localAuth.passwordProblem('soletrasaqui'));
  assert.equal(localAuth.passwordProblem('segura123'), null);
  let t = 1_000_000;
  const cfg = localConfig(() => t);
  const a = localAuth.signAccess(cfg, 'u1', 's1');
  assert.deepEqual(localAuth.verifyAccess(cfg, a.token), { userId: 'u1', sessionId: 's1' });
  t = a.expiresAt + 1;
  assert.throws(() => localAuth.verifyAccess(cfg, a.token), (e: Error & { code?: string }) => e.code === 'TOKEN_EXPIRED');
  assert.throws(() => localAuth.verifyAccess(cfg, 'v1.x.y'), (e: Error & { status?: number }) => e.status === 401);
});

test('API local: registo → sessão → catálogo → registar pacote → consumo → insights → logout (sem rede)', async () => {
  const cfg = localConfig();
  const server = createLocalServer(openDb(':memory:'), cfg);
  const calls: string[] = [];
  const tokens = memTokens();
  const api = endpoints(createClient({
    baseUrl: 'local://device',
    tokens,
    fetchImpl: ((input: string, init?: Parameters<typeof server>[1]) => (calls.push(String(input)), server(String(input), init))) as unknown as typeof fetch,
    sleep: async () => undefined,
  }));

  await assert.rejects(api.auth.login({ phone: '841234567', password: 'segura123' }), (e: ApiError) => e.code === 'INVALID_CREDENTIALS');
  await assert.rejects(api.auth.register({ name: 'Ana', phone: '84 123 4567', password: 'curta', operator: 'vodacom' }), (e: ApiError) => e.kind === 'validation');
  const reg = await api.auth.register({ name: 'Armenio', phone: '84 123 4567', password: 'segura123', operator: 'vodacom', device: 'teste' });
  await tokens.set(reg.tokens);
  await assert.rejects(api.auth.register({ name: 'Bia', phone: '841234567', password: 'segura123', operator: 'vodacom' }), (e: ApiError) => e.kind === 'conflict');

  const me = await api.me.get();
  assert.equal(me.user.name, 'Armenio');
  assert.equal(me.user.operator, 'vodacom');
  assert.equal((await api.me.update({ name: 'Armenio H.' })).user.name, 'Armenio H.');

  const cat = await api.catalog();
  assert.ok(cat && cat.packages.filter((p) => !p.retired).length > 40);

  const t0 = Date.now();
  const body = { packageId: 'v-semanal200', activatedAt: t0 - 2 * D, mode: 'new' as const, source: 'onboarding' as const };
  const a = await api.records.create(body, 'chave-a');
  const again = await api.records.create(body, 'chave-a');
  assert.equal(again.record.id, a.record.id, 'idempotência pela chave');
  assert.ok(a.record.id);
  const list = await api.records.list();
  assert.ok(list.records.length >= 1);
  const rd = await api.records.reading(a.record.id, 0.5, 'manual');
  assert.ok(rd.record);

  const hour = Math.floor((t0 - 3 * H) / H) * H;
  const up = await api.usage.upload([{ hour, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 50_000_000, bgBytes: 5_000_000 }]);
  assert.equal(up.accepted, 1);
  const apps = await api.usage.apps(t0 - D, t0);
  assert.ok(apps.apps.some((x) => x.packageName === 'com.whatsapp'));
  const heat = await api.usage.heatmap(t0 - D, t0, { packageName: 'com.whatsapp' });
  assert.ok(heat);
  assert.ok((await api.insights.list()).insights);
  assert.ok((await api.insights.ideal()).options);
  assert.ok(await api.me.exportCsv());

  const ses = await api.me.sessions();
  assert.equal(ses.sessions.length, 1);

  // login a seguir ao registo (outro dispositivo/sessão) e logout invalida o token
  const login = await api.auth.login({ phone: '841234567', password: 'segura123' });
  assert.equal(login.user.id, reg.user.id);
  await api.auth.logout();
  await tokens.set({ ...reg.tokens });
  await assert.rejects(api.me.get(), (e: ApiError) => e.kind === 'auth');

  assert.ok(calls.every((c) => c.startsWith('local://device/v1/') || c.startsWith('local://device/health')), 'nenhum pedido saiu para a rede');
});

test('API local: renovação da sessão (refresh) e rota/método inexistentes', async () => {
  let t = Date.now();
  const cfg = localConfig(() => t);
  const server = createLocalServer(openDb(':memory:'), cfg);
  const tokens = memTokens();
  const api = endpoints(createClient({ baseUrl: 'local://device', tokens, fetchImpl: ((i: string, init?: never) => server(String(i), init)) as unknown as typeof fetch, sleep: async () => undefined }));
  const reg = await api.auth.register({ name: 'Ana', phone: '841111111', password: 'segura123', operator: 'tmcel' });
  await tokens.set(reg.tokens);
  t += 8 * D; // o token de acesso (7 dias) expira → refresh transparente
  assert.equal((await api.me.get()).user.id, reg.user.id);
  assert.notEqual((await tokens.get())!.accessToken, reg.tokens.accessToken);
  assert.equal((await server('local://device/nada')).status, 404);
  assert.equal((await server('local://device/health', { method: 'DELETE' })).status, 405);
  assert.equal(((await (await server('local://device/health')).json()) as { ok: boolean }).ok, true);
});

function localApi(t: { now: number }) {
  const cfg = localConfig(() => t.now);
  const db = openDb(':memory:');
  const server = createLocalServer(db, cfg);
  const tokens = memTokens();
  const api = endpoints(createClient({ baseUrl: 'local://device', tokens, fetchImpl: ((i: string, init?: never) => server(String(i), init)) as unknown as typeof fetch, sleep: async () => undefined }));
  return { db, server, tokens, api };
}

test('API local: registar pacote guarda preço/volume (instantâneo) e usage_daily agrega o consumo', async () => {
  const clock = { now: Math.floor(Date.now() / H) * H + 30 * 60_000 };
  const { db, tokens, api } = localApi(clock);
  const reg = await api.auth.register({ name: 'Rui', phone: '842222222', password: 'segura123', operator: 'vodacom' });
  await tokens.set(reg.tokens);

  const rec = await api.records.create({ packageId: 'v-semanal200', activatedAt: clock.now - 2 * D, mode: 'new', source: 'onboarding' }, 'k1');
  const row = db.prepare('SELECT price_mzn, gb_snap FROM records WHERE id = ?').get(rec.record.id) as { price_mzn: number; gb_snap: number };
  assert.ok(row.price_mzn > 0 && row.gb_snap > 0, 'preço e volume gravados no registo');
  assert.equal(rec.record.priceMzn, row.price_mzn);

  // consumo em dois dias completos distintos (há 6 e 5 dias) + um recente
  const base = Math.floor((clock.now - 6 * D) / D) * D;
  const buckets = [
    { hour: base + 2 * H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 100_000_000, bgBytes: 0 },
    { hour: base + 10 * H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 50_000_000, bgBytes: 10_000_000 },
    { hour: base + D + 5 * H, packageName: 'com.youtube', label: 'YouTube', fgBytes: 200_000_000, bgBytes: 0 },
    { hour: Math.floor((clock.now - 2 * H) / H) * H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 20_000_000, bgBytes: 0 },
  ];
  assert.equal((await api.usage.upload(buckets)).accepted, 4);
  assert.equal((await api.usage.upload(buckets)).accepted, 4, 'reenviar é idempotente');

  const daily = db.prepare('SELECT COUNT(*) AS n, SUM(fg_bytes + bg_bytes) AS b FROM usage_daily WHERE user_id = ?').get(reg.user.id) as { n: number; b: number };
  assert.ok(daily.n >= 3);
  assert.equal(daily.b, 380_000_000, 'usage_daily soma as horas sem duplicar');
  assert.ok(db.prepare('SELECT tz FROM usage_daily_meta WHERE user_id = ?').get(reg.user.id));

  const apps = await api.usage.apps(clock.now - 10 * D, clock.now);
  const gb = (p: string) => apps.apps.find((a) => a.packageName === p)!.gb;
  assert.ok(Math.abs(gb('com.whatsapp') - 0.18 / 1.073741824) < 0.01, 'WhatsApp = 180 MB');
  assert.ok(Math.abs(gb('com.youtube') - 0.2 / 1.073741824) < 0.01, 'YouTube = 200 MB');
  assert.ok(apps.totalGb > 0.3);

  // backfill: sem usage_daily_meta (utilizador anterior à migração) reconstrói a partir das horas
  db.prepare('DELETE FROM usage_daily').run();
  db.prepare('DELETE FROM usage_daily_meta').run();
  const again = await api.usage.apps(clock.now - 10 * D, clock.now);
  assert.equal(again.totalGb, apps.totalGb);
  assert.equal((db.prepare('SELECT SUM(fg_bytes + bg_bytes) AS b FROM usage_daily').get() as { b: number }).b, 380_000_000);

  // o apagar da conta limpa também as tabelas novas é testado pelo servidor; aqui só a rota anónima de diagnóstico
  const { server } = localApi(clock);
  const diag = await server('local://device/v1/diagnostics', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appVersion: '1.0.0', platform: 'android', events: [{ area: 'x', message: 'y', at: 1 }] }) });
  assert.equal(diag.status, 204);
});

test('API local: leitura de saldo e consumo medido depois dela; pacote expirado fixa used_gb', async () => {
  const clock = { now: Math.floor(Date.now() / H) * H + 30 * 60_000 };
  const { db, tokens, api } = localApi(clock);
  const reg = await api.auth.register({ name: 'Eva', phone: '843333333', password: 'segura123', operator: 'vodacom' });
  await tokens.set(reg.tokens);
  const rec = await api.records.create({ packageId: 'v-semanal200', activatedAt: clock.now - 3 * D, mode: 'new', source: 'onboarding' }, 'k2');
  const total = rec.record.boughtGb;

  const afterReading = await api.records.reading(rec.record.id, total / 2, 'manual');
  assert.ok(Math.abs(afterReading.record.usedGb - total / 2) < 0.01, 'a leitura é autoritativa');

  clock.now += 2 * H;
  const hour = Math.floor((clock.now - H) / H) * H;
  await api.usage.upload([{ hour, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 107_374_182, bgBytes: 0 }]); // ~0,1 GiB
  const listed = (await api.records.list()).records.find((r) => r.id === rec.record.id)!;
  assert.ok(listed.usedGb > afterReading.record.usedGb + 0.05, 'consumo posterior à leitura soma-se ao saldo lido');

  // depois de expirar, used_gb é gravado e as horas já não contam
  clock.now += 30 * D;
  const expired = (await api.records.list()).records.find((r) => r.id === rec.record.id)!;
  assert.equal(expired.status, 'expired');
  const stored = (db.prepare('SELECT used_gb FROM records WHERE id = ?').get(rec.record.id) as { used_gb: number }).used_gb;
  assert.ok(stored > 0, 'used_gb gravado no registo expirado');
  assert.ok(Math.abs(expired.usedGb - stored) < 0.002);
});
