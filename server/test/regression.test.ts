import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, register, H, D } from './helpers.ts';
import { purgeOldUsage } from '../src/usage.ts';

const GB = 1024 ** 3;
const S200_GB = 6661 / 1024; // v-semanal200: 200 MZN, 6661 MB, 7 dias
/** O token de acesso dura 15 min no relógio controlável: depois de avançar o relógio, volta a autenticar. */
const relogin = async (api: Awaited<ReturnType<typeof start>>, phone = '841234567') => (await api.call('POST', '/v1/auth/login', { body: { phone, password: 'segura123' } })).body.tokens.accessToken as string;
const hourOf = (t: number) => Math.floor(t / H) * H;
const bucket = (hour: number, gb: number) => ({ hour, packageName: 'com.tiktok', label: 'TikTok', fgBytes: Math.round(gb * GB), bgBytes: 0 });

test('(a) leitura de saldo + consumo medido depois dela, limitado ao volume', async () => {
  const api = await start();
  try {
    let { token } = await register(api);
    const t0 = api.clock.t; // 18:41
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: t0 - 5 * H } });
    const id = rec.body.record.id;
    // antes da leitura: 17h (0.3 GB) e 18h (0.2 GB, hora em que a leitura é feita)
    await api.call('POST', '/v1/usage', { token, body: { buckets: [bucket(hourOf(t0) - H, 0.3), bucket(hourOf(t0), 0.2)] } });
    const rd = await api.call('POST', `/v1/records/${id}/readings`, { token, body: { remainingGb: S200_GB - 1, source: 'ussd' } });
    assert.equal(rd.status, 201, rd.text);
    assert.equal(rd.body.record.usedGb, 1, 'a leitura é autoritativa; consumo anterior não se soma');

    // depois da leitura: 19h e 20h com 0.25 GB cada
    api.clock.t = t0 + 3 * H;
    token = await relogin(api);
    await api.call('POST', '/v1/usage', { token, body: { buckets: [bucket(hourOf(t0) + H, 0.25), bucket(hourOf(t0) + 2 * H, 0.25)] } });
    const after = await api.call('GET', `/v1/records/${id}`, { token });
    assert.equal(after.body.record.usedGb, 1.5);
    assert.equal(after.body.record.freeGb, Math.round((S200_GB - 1.5) * 1000) / 1000);
    const rec2 = await api.call('GET', `/v1/records/${id}/reconciliation`, { token });
    assert.equal(rec2.body.reconciliation.operatorUsedGb, 1.5);

    // limitado ao volume do pacote
    await api.call('POST', '/v1/usage', { token, body: { buckets: [bucket(hourOf(t0) + 3 * H, 20)] } });
    api.clock.t = t0 + 4 * H;
    token = await relogin(api);
    const capped = await api.call('GET', `/v1/records/${id}`, { token });
    assert.equal(capped.body.record.usedGb, Math.round(S200_GB * 1000) / 1000);
    assert.equal(capped.body.record.freeGb, 0);
  } finally {
    await api.close();
  }
});

test('(b) preço e volume ficam fixos no registo (spent, lostMzn, CSV) e registos antigos são preenchidos', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const now = api.clock.t;
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: now - 9 * D } });
    assert.equal(rec.status, 201);
    const id = rec.body.record.id;
    const row = api.db.prepare('SELECT price_mzn, gb_snap FROM records WHERE id = ?').get(id) as any;
    assert.deepEqual([row.price_mzn, row.gb_snap], [200, S200_GB], 'instantâneo gravado no registo');

    // catálogo "mudou": o instantâneo (150 MZN, 5 GB) é o que conta
    api.db.prepare('UPDATE records SET price_mzn = 150, gb_snap = 5 WHERE id = ?').run(id);
    const rd = await api.call('POST', `/v1/records/${id}/readings`, { token, body: { remainingGb: 2.6, source: 'sms' } });
    assert.equal(rd.status, 201, rd.text);
    const list = await api.call('GET', '/v1/records', { token });
    const v = list.body.records[0];
    assert.equal(v.status, 'expired');
    assert.deepEqual([v.priceMzn, v.boughtGb, v.usedGb, v.lostGb, v.lostMzn], [150, 5, 2.4, 2.6, 78]);
    assert.equal(list.body.summary.spent, 150);
    assert.equal(list.body.summary.lostMzn, 78);
    const csv = await api.call('GET', '/v1/me/export.csv', { token });
    const cols = csv.text.split('\r\n')[1]!.split(';');
    assert.deepEqual([cols[6], cols[7], cols[8], cols[9], cols[10]], ['150', '5.000', '2.4', '2.6', '78']);

    // registo antigo sem instantâneo: preenchido na 1.ª leitura com os valores do catálogo
    api.db.prepare('UPDATE records SET price_mzn = NULL, gb_snap = NULL WHERE id = ?').run(id);
    const again = await api.call('GET', '/v1/records', { token });
    assert.equal(again.body.records[0].priceMzn, 200);
    const filled = api.db.prepare('SELECT price_mzn, gb_snap FROM records WHERE id = ?').get(id) as any;
    assert.deepEqual([filled.price_mzn, filled.gb_snap], [200, S200_GB]);
    // depois de fixado, já não segue o catálogo
    api.db.prepare('UPDATE records SET price_mzn = 180 WHERE id = ?').run(id);
    assert.equal((await api.call('GET', '/v1/records', { token })).body.summary.spent, 180);
  } finally {
    await api.close();
  }
});

test('(c) pacote expirado: used_gb final sobrevive à purga de usage_hourly', async () => {
  const api = await start();
  try {
    let { token } = await register(api);
    const now = api.clock.t;
    const act = hourOf(now) - 50 * D;
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: act } });
    const id = rec.body.record.id;
    await api.call('POST', '/v1/usage', { token, body: { buckets: [bucket(act + 2 * H, 2), bucket(act + 30 * H, 1)] } });
    const before = await api.call('GET', `/v1/records/${id}`, { token });
    assert.equal(before.body.record.status, 'expired');
    assert.equal(before.body.record.usedGb, 3);
    assert.equal((api.db.prepare('SELECT used_gb FROM records WHERE id = ?').get(id) as any).used_gb, 3, 'consumo final gravado');

    api.clock.t = now + 60 * D; // horas com >90 dias
    token = await relogin(api);
    const purged = purgeOldUsage(api.db, api.clock.t);
    assert.ok(purged.hourly >= 2);
    assert.equal((api.db.prepare('SELECT COUNT(*) AS n FROM usage_hourly').get() as any).n, 0);
    const afterPurge = await api.call('GET', `/v1/records/${id}`, { token });
    assert.equal(afterPurge.body.record.usedGb, 3, 'não volta a 0');
    assert.equal(afterPurge.body.record.lostGb, Math.round((S200_GB - 3) * 1000) / 1000);
    assert.equal((await api.call('GET', '/v1/records', { token })).body.summary.usedGb, 3);
  } finally {
    await api.close();
  }
});

test('(c2) expirado com leitura: purga não reduz o consumo', async () => {
  const api = await start();
  try {
    let { token } = await register(api);
    const now = api.clock.t;
    const act = hourOf(now) - 20 * D;
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: act } });
    const id = rec.body.record.id;
    api.clock.t = act + 3 * D;
    token = await relogin(api);
    await api.call('POST', `/v1/records/${id}/readings`, { token, body: { remainingGb: 4, source: 'manual' } });
    api.clock.t = now;
    token = await relogin(api);
    await api.call('POST', '/v1/usage', { token, body: { buckets: [bucket(act + 4 * D, 1)] } });
    const v1 = (await api.call('GET', `/v1/records/${id}`, { token })).body.record;
    assert.equal(v1.status, 'expired');
    assert.equal(v1.usedGb, Math.round((S200_GB - 4 + 1) * 1000) / 1000);
    api.clock.t = now + 80 * D;
    token = await relogin(api);
    purgeOldUsage(api.db, api.clock.t);
    assert.equal((await api.call('GET', `/v1/records/${id}`, { token })).body.record.usedGb, v1.usedGb);
  } finally {
    await api.close();
  }
});

test('(d) duplicado 409 e idempotency-key repetida devolve o mesmo registo', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const now = api.clock.t;
    const post = (body: unknown, key?: string) => api.call('POST', '/v1/records', { token, body, headers: key ? { 'idempotency-key': key } : {} });
    const a = await post({ packageId: 'v-semanal200', activatedAt: now - 2 * H }, 'key-1');
    assert.equal(a.status, 201);
    const same = await post({ packageId: 'v-semanal200', activatedAt: now - 2 * H }, 'key-1');
    assert.equal(same.status, 200);
    assert.equal(same.body.record.id, a.body.record.id);
    assert.equal(same.body.idempotent, true);
    // mesmo pacote, hora a menos de 1 min, outra chave ou sem chave = duplicado
    for (const [off, key] of [[0, undefined], [30_000, 'key-2']] as const) {
      const d = await post({ packageId: 'v-semanal200', activatedAt: now - 2 * H + off }, key);
      assert.equal(d.status, 409, d.text);
      assert.equal(d.body.error.code, 'DUPLICATE');
    }
    // 409 não deixa a chave associada a nada nem cria registos
    assert.equal((await api.call('GET', '/v1/records', { token })).body.records.length, 1);
    // outro pacote ou hora distinta (>1 min) é permitido
    assert.equal((await post({ packageId: 'v-semanal100', activatedAt: now - 2 * H, mode: 'new' })).status, 201);
    assert.equal((await post({ packageId: 'v-semanal200', activatedAt: now - 2 * H - 2 * 60_000, mode: 'new' })).status, 201);
    assert.equal((await api.call('GET', '/v1/records', { token })).body.records.length, 3);
    // a chave é por utilizador
    const other = await register(api, '842222222');
    const o = await api.call('POST', '/v1/records', { token: other.token, body: { packageId: 'v-semanal200', activatedAt: now - 2 * H }, headers: { 'idempotency-key': 'key-1' } });
    assert.equal(o.status, 201);
    assert.notEqual(o.body.record.id, a.body.record.id);
  } finally {
    await api.close();
  }
});

test('(e) isolamento entre utilizadores', async () => {
  const api = await start();
  try {
    const a = await register(api);
    const b = await register(api, '842222222');
    const now = api.clock.t;
    const rec = await api.call('POST', '/v1/records', { token: a.token, body: { packageId: 'v-semanal200', activatedAt: now - 3 * H } });
    const id = rec.body.record.id;
    assert.equal((await api.call('POST', `/v1/records/${id}/readings`, { token: a.token, body: { remainingGb: 3, source: 'ussd' } })).status, 201);

    assert.equal((await api.call('GET', `/v1/records/${id}`, { token: b.token })).status, 404);
    assert.equal((await api.call('GET', `/v1/records/${id}/reconciliation`, { token: b.token })).status, 404);
    assert.equal((await api.call('POST', `/v1/records/${id}/readings`, { token: b.token, body: { remainingGb: 1, source: 'ussd' } })).status, 404);
    assert.equal((await api.call('PATCH', `/v1/records/${id}`, { token: b.token, body: { activatedAt: now - H } })).status, 404);
    assert.equal((await api.call('DELETE', `/v1/records/${id}`, { token: b.token })).status, 404);
    const list = await api.call('GET', '/v1/records', { token: b.token });
    assert.deepEqual([list.body.records.length, list.body.summary.spent], [0, 0]);
    assert.ok(!(await api.call('GET', '/v1/me/export.csv', { token: b.token })).text.includes(id));

    // nada mudou para o dono
    const mine = await api.call('GET', `/v1/records/${id}`, { token: a.token });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.record.usedGb, Math.round((S200_GB - 3) * 1000) / 1000);
    assert.equal((api.db.prepare('SELECT COUNT(*) AS n FROM readings WHERE record_id = ?').get(id) as any).n, 1);
    assert.ok((await api.call('GET', '/v1/me/export.csv', { token: a.token })).text.includes(id));
  } finally {
    await api.close();
  }
});
