import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { start, register, H, D } from './helpers.ts';
import { MIGRATIONS, openDb } from '../src/db.ts';

const MB = 1024 * 1024;

async function totalMb(api: Awaited<ReturnType<typeof start>>, token: string, net = 'mobile') {
  const r = await api.call('GET', `/v1/usage/apps?from=${api.clock.t - 7 * D}&to=${api.clock.t + H}&net=${net}`, { token });
  assert.equal(r.status, 200);
  return Math.round(r.body.totalGb * 1024);
}

test('vários dispositivos: somam-se; o mesmo dispositivo substitui; leituras agregam', async () => {
  const api = await start();
  try {
    const { token, user } = await register(api);
    const hour = Math.floor(api.clock.t / H) * H - 2 * H;
    const b = (fg: number) => ({ buckets: [{ hour, packageName: 'com.x', label: 'X', fgBytes: fg * MB, bgBytes: 0 }] });
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { ...b(10), deviceId: 'phone-a-0001' } })).status, 200);
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { ...b(5), deviceId: 'phone-b-0002' } })).status, 200);
    assert.equal(await totalMb(api, token), 15, 'dois telemóveis somam-se');
    // o mesmo dispositivo reenviar substitui só a sua linha
    await api.call('POST', '/v1/usage', { token, body: { ...b(12), deviceId: 'phone-a-0001' } });
    assert.equal(await totalMb(api, token), 17);
    const hourly = api.db.prepare('SELECT device_id, fg_bytes FROM usage_hourly WHERE user_id = ? ORDER BY device_id').all(user.id) as { device_id: string; fg_bytes: number }[];
    assert.deepEqual(hourly.map((r) => [r.device_id, r.fg_bytes / MB]), [['phone-a-0001', 12], ['phone-b-0002', 5]]);
    const daily = api.db.prepare('SELECT device_id, fg_bytes FROM usage_daily WHERE user_id = ? ORDER BY device_id').all(user.id) as { device_id: string; fg_bytes: number }[];
    assert.deepEqual(daily.map((r) => [r.device_id, r.fg_bytes / MB]), [['phone-a-0001', 12], ['phone-b-0002', 5]]);
    // consumo atribuído ao pacote soma os dois
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: hour - H, mode: 'new', source: 'catalog' } });
    assert.equal(rec.status, 201);
    const got = await api.call('GET', `/v1/records/${rec.body.record.id}`, { token });
    assert.ok(Math.abs(got.body.record.usedGb - 17 / 1024) < 0.002);
    const ov = await api.call('GET', `/v1/usage/overview?from=${hour - D}&to=${hour + 2 * H}`, { token });
    assert.ok(Math.abs(ov.body.mobile.gb * 1024 - 17) < 0.01);
    // deviceId inválido é recusado
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { ...b(1), deviceId: 'a b/c' } })).status, 400);
  } finally {
    await api.close();
  }
});

test('/v1/usage devolve changed só quando há horas novas ou diferentes', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const hour = Math.floor(api.clock.t / H) * H - H;
    const body = { buckets: [{ hour, packageName: 'com.x', label: 'X', fgBytes: 3 * MB, bgBytes: 1 }], deviceId: 'phone-a-0001' };
    assert.equal((await api.call('POST', '/v1/usage', { token, body })).body.changed, true);
    assert.equal((await api.call('POST', '/v1/usage', { token, body })).body.changed, false, 'reenvio idêntico');
    const r = await api.call('POST', '/v1/usage', { token, body: { ...body, buckets: [{ ...body.buckets[0], fgBytes: 4 * MB }] } });
    assert.equal(r.body.changed, true);
    assert.equal(r.body.accepted, 1);
    const other = await api.call('POST', '/v1/usage', { token, body: { ...body, deviceId: 'phone-b-0002' } });
    assert.equal(other.body.changed, true, 'outro dispositivo com horas novas');
  } finally {
    await api.close();
  }
});

test('migração: linhas antigas ficam com device_id vazio e são adotadas por um dispositivo identificado (sem contar duas vezes)', async () => {
  const api = await start();
  try {
    const { token, user } = await register(api);
    const hour = Math.floor(api.clock.t / H) * H - 2 * H;
    // versão antiga da app: sem deviceId
    await api.call('POST', '/v1/usage', { token, body: { buckets: [{ hour, packageName: 'com.x', label: 'X', fgBytes: 10 * MB, bgBytes: 0 }] } });
    assert.deepEqual((api.db.prepare('SELECT DISTINCT device_id FROM usage_hourly WHERE user_id = ?').all(user.id) as { device_id: string }[]).map((r) => r.device_id), ['']);
    // depois da atualização, o mesmo telemóvel reenvia as últimas horas com o seu id
    const r = await api.call('POST', '/v1/usage', { token, body: { deviceId: 'phone-a-0001', buckets: [{ hour, packageName: 'com.x', label: 'X', fgBytes: 10 * MB, bgBytes: 0 }] } });
    assert.equal(r.body.changed, false, 'mesmos valores que a linha antiga');
    assert.equal(await totalMb(api, token), 10, 'não duplica');
    assert.equal((api.db.prepare('SELECT COUNT(*) AS n FROM usage_hourly WHERE user_id = ?').get(user.id) as { n: number }).n, 1);
    assert.equal((api.db.prepare("SELECT COUNT(*) AS n FROM usage_daily WHERE user_id = ? AND device_id = ''").get(user.id) as { n: number }).n, 0);
  } finally {
    await api.close();
  }
});

test('migração do esquema: base com a versão anterior passa a ter device_id sem perder dados', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-mig-'));
  try {
    const path = join(dir, 'old.db');
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE schema_version (version INTEGER NOT NULL)');
    const n = MIGRATIONS.length - 1;
    for (let i = 0; i < n; i++) old.exec(MIGRATIONS[i]!);
    old.prepare('INSERT INTO schema_version (version) VALUES (?)').run(n);
    old.prepare("INSERT INTO users (id, phone, name, operator, password_hash, created_at, updated_at) VALUES ('u1','841234567','A','vodacom','x',1,1)").run();
    old.prepare("INSERT INTO usage_hourly (user_id, hour, package_name, net, sim, label, fg_bytes, bg_bytes) VALUES ('u1', 3600000, 'com.a', 'mobile', 1, 'A', 7, 8)").run();
    old.prepare("INSERT INTO usage_daily (user_id, day, package_name, net, label, fg_bytes, bg_bytes) VALUES ('u1', '2026-01-01', 'com.a', 'mobile', 'A', 7, 8)").run();
    old.close();
    const db = openDb(path);
    assert.deepEqual(db.prepare('SELECT device_id, sim, fg_bytes, bg_bytes FROM usage_hourly').all().map((r) => ({ ...r })), [{ device_id: '', sim: 1, fg_bytes: 7, bg_bytes: 8 }]);
    assert.deepEqual(db.prepare('SELECT device_id, fg_bytes FROM usage_daily').all().map((r) => ({ ...r })), [{ device_id: '', fg_bytes: 7 }]);
    // chave composta inclui o dispositivo
    db.prepare("INSERT INTO usage_hourly (user_id, hour, package_name, net, device_id, sim, label, fg_bytes, bg_bytes) VALUES ('u1', 3600000, 'com.a', 'mobile', 'd1', 1, 'A', 1, 1)").run();
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM usage_hourly').get() as { n: number }).n, 2);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('backup: exportação soma dispositivos e a restauração não duplica dias já existentes', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const hour = Math.floor(api.clock.t / H) * H - 2 * H;
    for (const [d, mb] of [['phone-a-0001', 10], ['phone-b-0002', 5]] as const) await api.call('POST', '/v1/usage', { token, body: { deviceId: d, buckets: [{ hour, packageName: 'com.x', label: 'X', fgBytes: mb * MB, bgBytes: 0 }] } });
    const exp = await api.call('GET', '/v1/me/backup', { token });
    assert.equal(exp.status, 200);
    assert.equal(exp.body.usage_daily.length, 1);
    assert.equal(exp.body.usage_daily[0].fg_bytes, 15 * MB);
    const res = await api.call('POST', '/v1/me/restore', { token, body: exp.body });
    assert.equal(res.status, 200);
    assert.equal(res.body.usageDaily.imported, 0, 'o dia já existe (noutros dispositivos)');
    assert.equal(await totalMb(api, token), 15);
  } finally {
    await api.close();
  }
});

test('chargedMt: o valor cobrado substitui o preço do catálogo (custo/GB e perda)', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const at = api.clock.t - 8 * D; // v-diario20 já expirou
    const a = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-diario20', activatedAt: at, mode: 'new', source: 'sms', chargedMt: 10 } });
    assert.equal(a.status, 201);
    assert.equal(a.body.record.priceMzn, 10);
    assert.equal(a.body.record.status, 'expired');
    // sem uso: perdeu o pacote inteiro → lostMzn = valor cobrado, não o do catálogo
    assert.equal(a.body.record.lostMzn, 10);
    const b = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-diario20', activatedAt: at - 3 * D, mode: 'new', source: 'catalog' } });
    assert.equal(b.status, 201);
    assert.notEqual(b.body.record.priceMzn, 10, 'sem chargedMt usa o catálogo');
    const list = await api.call('GET', '/v1/records', { token });
    assert.equal(list.body.summary.spent, 10 + b.body.record.priceMzn);
    for (const bad of [-1, 'x', 1e9]) assert.equal((await api.call('POST', '/v1/records', { token, body: { packageId: 'v-diario20', activatedAt: at - 5 * D, mode: 'new', source: 'sms', chargedMt: bad } })).status, 400);
  } finally {
    await api.close();
  }
});

test('GET /v1/records: ETag e If-None-Match → 304 quando nada mudou', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const first = await api.call('GET', '/v1/records?status=all', { token });
    const etag = first.headers.get('etag');
    assert.ok(etag);
    const same = await api.call('GET', '/v1/records?status=all', { token, headers: { 'if-none-match': etag! } });
    assert.equal(same.status, 304);
    await api.call('POST', '/v1/records', { token, body: { packageId: 'v-diario20', activatedAt: api.clock.t - H, mode: 'new', source: 'catalog' } });
    const after = await api.call('GET', '/v1/records?status=all', { token, headers: { 'if-none-match': etag! } });
    assert.equal(after.status, 200);
    assert.notEqual(after.headers.get('etag'), etag);
  } finally {
    await api.close();
  }
});
