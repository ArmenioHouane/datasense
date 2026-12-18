import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, D, H } from '../server/test/helpers.ts';
import { createClient, type TokenStore } from '../src/api/client.ts';
import { endpoints } from '../src/api/endpoints.ts';
import type { Tokens, UsageBucket } from '../src/api/types.ts';
import { createOutbox, flushBackoff, FLUSH_BACKOFF_MS, uid, type OutboxOp } from '../src/sync/outbox.ts';
import { resetUsageDigest, syncUsage } from '../src/sync/usageSync.ts';

function memTokens(): TokenStore {
  const s = { v: null as Tokens | null, async get() { return s.v; }, async set(t: Tokens | null) { s.v = t; } };
  return s;
}

test('outbox: id real persistido logo após criar — leitura que falha por rede não se perde no flush seguinte', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    // a rede cai logo depois de o registo ser criado
    let dropAfterCreate = false;
    let offline = false;
    const f: typeof fetch = async (input, init) => {
      if (offline) throw new TypeError('Network request failed');
      const res = await fetch(input, init);
      if (dropAfterCreate && init?.method === 'POST' && String(input).endsWith('/v1/records')) offline = true;
      return res;
    };
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: f, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Rui', phone: '842222222', password: 'segura123', operator: 'vodacom' })).tokens);
    const t0 = Date.now();
    let stored: OutboxOp[] = [];
    const storage = { load: async () => stored, save: async (o: OutboxOp[]) => void (stored = o.map((x) => ({ ...x }))) };
    const outbox = createOutbox(api, storage);
    const tempId = 'tmp-' + uid();
    await outbox.enqueue({ id: uid(), at: t0, type: 'createRecord', tempId, body: { packageId: 'v-semanal200', activatedAt: t0 - H, mode: 'new', source: 'catalog' } });
    await outbox.enqueue({ id: uid(), at: t0, type: 'reading', recordId: tempId, remainingGb: 5.5, source: 'manual' });
    dropAfterCreate = true;
    const r1 = await outbox.flush();
    assert.equal(r1.sent, 1, 'só o registo foi criado');
    assert.equal(r1.remaining, 1);
    const realId = r1.idMap[tempId]!;
    assert.ok(realId);
    // a operação pendente já aponta para o id real (também no armazenamento)
    assert.equal(stored.length, 1);
    assert.equal(stored[0]!.type === 'reading' && stored[0]!.recordId, realId);

    // volta a rede; nova instância (app reiniciada) só com o que ficou guardado
    offline = false;
    dropAfterCreate = false;
    const r2 = await createOutbox(api, storage).flush();
    assert.equal(r2.sent, 1);
    assert.equal(r2.failed.length, 0, 'sem 404 do id provisório');
    const list = await api.records.list();
    assert.equal(list.records.length, 1);
    assert.equal(list.records[0]!.usedGb, 1.005, 'o saldo lido não se perdeu (6,505 − 5,5)');
  } finally {
    await srv.close();
  }
});

test('outbox: definições offline ficam na fila (fundidas), seguem ao voltar a rede e 4xx é descartado', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    let offline = true;
    const f: typeof fetch = async (input, init) => {
      if (offline) throw new TypeError('Network request failed');
      return fetch(input, init);
    };
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: offline ? fetch : f, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Ana', phone: '845555555', password: 'segura123', operator: 'vodacom' })).tokens);
    const api2 = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: f, sleep: async () => undefined }));
    let stored: OutboxOp[] = [];
    const outbox = createOutbox(api2, { load: async () => stored, save: async (o) => void (stored = [...o]) });
    await outbox.enqueue({ id: uid(), at: 1, type: 'settings', patch: { theme: 'dark', alerts: { h24: false } } });
    await outbox.enqueue({ id: uid(), at: 2, type: 'settings', patch: { seed: 'green', alerts: { h3: false } } });
    assert.equal(await outbox.size(), 1, 'alterações de definições fundem-se');
    const op = stored[0]!;
    assert.deepEqual(op.type === 'settings' && op.patch, { theme: 'dark', seed: 'green', alerts: { h24: false, h3: false } });
    assert.equal((await outbox.flush()).remaining, 1);
    offline = false;
    const r = await outbox.flush();
    assert.equal(r.sent, 1);
    assert.equal(r.settings?.theme, 'dark');
    const me = await api.me.get();
    assert.equal(me.settings.seed, 'green');
    assert.equal(me.settings.alerts.h3, false);
    assert.equal(me.settings.alerts.h24, false);
    // valor recusado pelo servidor (4xx): descartado e reportado, não bloqueia a fila
    await outbox.enqueue({ id: uid(), at: 3, type: 'settings', patch: { lowBalancePct: 7 } });
    const bad = await outbox.flush();
    assert.equal(bad.failed.length, 1);
    assert.equal(await outbox.size(), 0);
  } finally {
    await srv.close();
  }
});

test('consumo: changed só é true com medições novas/alteradas; dispositivos diferentes somam-se', async () => {
  const now = Date.now();
  const srv = await start({ t: now });
  try {
    const tokens = memTokens();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Tó', phone: '844444444', password: 'segura123', operator: 'vodacom' })).tokens);
    const h0 = Math.floor(now / H) * H;
    let mb = 20;
    const src = {
      async hourlyByApp(from: number, to: number): Promise<UsageBucket[]> {
        const out: UsageBucket[] = [];
        for (let h = Math.max(from, h0 - 5 * H); h < Math.min(to, h0 + H); h += H) out.push({ hour: h, packageName: 'com.x', label: 'X', fgBytes: mb * 1024 ** 2, bgBytes: 0 });
        return out;
      },
    };
    let cur: number | null = null;
    const cursor = { load: async () => cur, save: async (h: number) => void (cur = h) };
    const yieldFn = async () => undefined;
    const s1 = await syncUsage(api, src, cursor, now, { deviceId: 'phone-a-0001', yieldFn });
    assert.equal(s1.changed, true);
    const s2 = await syncUsage(api, src, cursor, now, { deviceId: 'phone-a-0001', yieldFn });
    assert.equal(s2.changed, false, 'reenvio das últimas horas sem mudança');
    assert.ok(s2.sent > 0);
    mb = 25;
    assert.equal((await syncUsage(api, src, cursor, now, { deviceId: 'phone-a-0001', yieldFn })).changed, true, 'valor revisto');
    // outro telemóvel da mesma conta: soma-se em vez de sobrescrever
    cur = null;
    mb = 10;
    await syncUsage(api, src, { load: async () => null, save: async () => undefined }, now, { deviceId: 'phone-b-0002', yieldFn });
    const apps = await api.usage.apps(now - 7 * D, now + H);
    // A: 2 h antigas a 20 MB + 4 h revistas a 25 MB (o reenvio só cobre as últimas 4 h) = 140; B: 6 h × 10 MB = 60
    assert.ok(Math.abs(apps.totalGb * 1024 - 200) < 0.5, `esperado 200 MB, obtido ${apps.totalGb * 1024}`);
  } finally {
    await srv.close();
  }
});

test('consumo: servidor sem `changed` → compara com o último envio; lotes pequenos com pausa entre eles', async () => {
  resetUsageDigest();
  const now = Date.now();
  const h0 = Math.floor(now / H) * H;
  const calls: number[] = [];
  const api = { usage: { upload: async (b: UsageBucket[]) => (calls.push(b.length), { accepted: b.length, lastHour: null }) } } as never;
  const src = { hourlyByApp: async (from: number, to: number): Promise<UsageBucket[]> => Array.from({ length: 10 }, (_, i) => ({ hour: h0 - i * H, packageName: 'com.x', label: 'X', fgBytes: 100 + i, bgBytes: 0 })).filter((b) => b.hour >= from && b.hour < to) };
  let cur: number | null = null;
  const cursor = { load: async () => cur, save: async (h: number) => void (cur = h) };
  let pauses = 0;
  const opts = { chunk: 4, yieldFn: async () => void pauses++ };
  const a = await syncUsage(api, src, cursor, now, opts);
  assert.deepEqual(calls, [4, 4, 2]);
  assert.equal(pauses, 2);
  assert.equal(a.changed, true);
  cur = null;
  assert.equal((await syncUsage(api, src, cursor, now, opts)).changed, false, 'mesmos buckets');
});

test('registo com chargedMt segue pela fila e pelo cliente', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Eva', phone: '846666666', password: 'segura123', operator: 'vodacom' })).tokens);
    let stored: OutboxOp[] = [];
    const outbox = createOutbox(api, { load: async () => stored, save: async (o) => void (stored = [...o]) });
    await outbox.enqueue({ id: uid(), at: 1, type: 'createRecord', tempId: 'tmp-1', body: { packageId: 'v-diario20', activatedAt: Date.now() - 8 * D, mode: 'new', source: 'sms', chargedMt: 12 } });
    assert.equal((await outbox.flush()).sent, 1);
    const { records, summary } = await api.records.list();
    assert.equal(summary.spent, 12);
    assert.equal(records[0]!.lostMzn, 12);
  } finally {
    await srv.close();
  }
});

test('lista condicional: 304 quando nada mudou', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Zé', phone: '847777777', password: 'segura123', operator: 'vodacom' })).tokens);
    const a = await api.records.listConditional('all', null);
    assert.ok(a.data && a.etag);
    const b = await api.records.listConditional('all', a.etag);
    assert.equal(b.data, null);
    assert.equal(b.etag, a.etag);
    await api.records.create({ packageId: 'v-diario20', activatedAt: Date.now() - H, mode: 'new', source: 'catalog' }, uid());
    const c = await api.records.listConditional('all', a.etag);
    assert.equal(c.data?.records.length, 1);
  } finally {
    await srv.close();
  }
});

test('backoff das retentativas: 30 s → 1 → 5 → 15 min', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(flushBackoff), [30_000, 60_000, 300_000, 900_000, 900_000, 900_000]);
  assert.deepEqual([...FLUSH_BACKOFF_MS], [30_000, 60_000, 300_000, 900_000]);
});
