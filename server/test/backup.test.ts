import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, register, H, D } from './helpers.ts';
import { PACKAGES, sellable } from '../src/domain/catalog.ts';

const PKG = [...PACKAGES.values()].filter((p) => sellable(p)).slice(0, 2).map((p) => p.id) as [string, string];
type Api = Awaited<ReturnType<typeof start>>;

async function seed(api: Api, token: string, userId: string) {
  const a = await api.call('POST', '/v1/records', { token, body: { packageId: PKG[0], activatedAt: api.clock.t - 3 * D, mode: 'new' } });
  const b = await api.call('POST', '/v1/records', { token, body: { packageId: PKG[1], activatedAt: api.clock.t - 1 * D, mode: 'new' } });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal((await api.call('POST', `/v1/records/${b.body.record.id}/readings`, { token, body: { remainingGb: 0.1, source: 'manual' } })).status, 201);
  const hour0 = Math.floor(api.clock.t / H) * H;
  assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets: [{ hour: hour0 - 5 * H, packageName: 'com.x', label: 'X', fgBytes: 1000, bgBytes: 10 }] } })).status, 200);
  assert.equal((await api.call('PUT', '/v1/me/settings', { token, body: { theme: 'dark', decimals: 1 } })).status, 200);
  void userId;
}

test('backup: export → restore noutra conta, sem dados sensíveis, e idempotente', async () => {
  const api = await start();
  try {
    const A = await register(api, '841234567');
    const B = await register(api, '851234567');
    await seed(api, A.token, A.user.id);
    const exp = await api.call('GET', '/v1/me/backup', { token: A.token });
    assert.equal(exp.status, 200);
    assert.equal(exp.body.version, 1);
    assert.equal(exp.body.records.length, 2);
    assert.equal(exp.body.readings.length, 1);
    assert.equal(exp.body.usage_daily.length, 1);
    assert.equal(exp.body.settings.theme, 'dark');
    assert.doesNotMatch(exp.text, /841234567|password|token_hash|Armenio|hash/i);

    const r1 = await api.call('POST', '/v1/me/restore', { token: B.token, body: exp.body });
    assert.equal(r1.status, 200, r1.text);
    assert.deepEqual(r1.body, { records: { received: 2, imported: 2, skipped: 0 }, readings: { received: 1, imported: 1, skipped: 0 }, usageDaily: { received: 1, imported: 1, skipped: 0 }, settingsApplied: true });
    const list = await api.call('GET', '/v1/records', { token: B.token });
    assert.equal(list.body.records.length, 2);
    // idempotente
    const r2 = await api.call('POST', '/v1/me/restore', { token: B.token, body: exp.body });
    assert.deepEqual([r2.body.records.imported, r2.body.readings.imported, r2.body.usageDaily.imported, r2.body.settingsApplied], [0, 0, 0, false]);
    assert.equal((await api.call('GET', '/v1/records', { token: B.token })).body.records.length, 2);
    // a conta original também ignora tudo (ids já existem) e a cópia da B reexporta igual em contagens
    const r3 = await api.call('POST', '/v1/me/restore', { token: A.token, body: exp.body });
    assert.equal(r3.body.records.imported, 0);
    assert.equal(r3.body.readings.imported, 0);
    const exp2 = await api.call('GET', '/v1/me/backup', { token: B.token });
    assert.equal(exp2.body.records.length, 2);
    assert.equal(exp2.body.readings.length, 1);
    // não apaga o que já existe: registo novo da B continua lá
    const extra = await api.call('POST', '/v1/records', { token: B.token, body: { packageId: PKG[0], activatedAt: api.clock.t - 10 * H, mode: 'new' } });
    assert.equal(extra.status, 201);
    await api.call('POST', '/v1/me/restore', { token: B.token, body: exp.body });
    assert.equal((await api.call('GET', '/v1/records', { token: B.token })).body.records.length, 3);
  } finally {
    await api.close();
  }
});

test('backup: exige sessão e rejeita payloads inválidos/maliciosos', async () => {
  const api = await start();
  try {
    const A = await register(api);
    await seed(api, A.token, A.user.id);
    const good = (await api.call('GET', '/v1/me/backup', { token: A.token })).body;
    assert.equal((await api.call('GET', '/v1/me/backup')).status, 401);
    assert.equal((await api.call('POST', '/v1/me/restore', { body: good })).status, 401);
    const bad = async (mut: (b: any) => void, ok = [400]) => {
      const b = structuredClone(good);
      mut(b);
      const r = await api.call('POST', '/v1/me/restore', { token: A.token, body: b });
      assert.ok(ok.includes(r.status), r.text);
    };
    await bad((b) => (b.version = 2));
    await bad((b) => delete b.records);
    await bad((b) => (b.records[0].package_id = 'nao-existe'));
    await bad((b) => (b.records[1].id = b.records[0].id));
    await bad((b) => (b.records[0].id = "x'; DROP TABLE records;--"));
    await bad((b) => (b.records[0].activated_at = Date.now() + 10 * D));
    await bad((b) => (b.records[0].activated_at = 1000));
    await bad((b) => (b.records[0].activated_at = '2026-12-01'));
    await bad((b) => (b.records[0].extra = 1));
    await bad((b) => (b.records[0].source = 'hack'));
    await bad((b) => (b.readings[0].record_id = 'aaaaaaaa-0000'));
    await bad((b) => (b.readings[0].remaining_gb = -1));
    await bad((b) => (b.usage_daily[0].day = '2026-02-31'));
    await bad((b) => (b.usage_daily[0].net = 'x'));
    await bad((b) => (b.usage_daily[0].fg_bytes = 1.5));
    await bad((b) => b.usage_daily.push({ ...b.usage_daily[0] }));
    await bad((b) => (b.settings.theme = 'neon'));
    await bad((b) => (b.records = new Array(1501).fill(b.records[0])), [400, 413]);
    await bad((b) => (b.records = { length: 1 }));
    assert.equal((await api.call('POST', '/v1/me/restore', { token: A.token, body: [] })).status, 400);
    assert.equal((await api.call('POST', '/v1/me/restore', { token: A.token, rawBody: '{nope', headers: { 'content-type': 'application/json' } })).status, 400);
    // nada foi alterado pelas tentativas falhadas
    assert.equal((await api.call('GET', '/v1/records', { token: A.token })).body.records.length, 2);
  } finally {
    await api.close();
  }
});
