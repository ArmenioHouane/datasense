import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, D, H } from '../server/test/helpers.ts';
import { ApiError, createClient, type TokenStore } from '../src/api/client.ts';
import { endpoints } from '../src/api/endpoints.ts';
import type { Tokens, UsageBucket } from '../src/api/types.ts';
import { createOutbox, optimisticRecord, uid, type OutboxOp } from '../src/sync/outbox.ts';
import { createSession, type SessionState } from '../src/auth/session.ts';
import { syncUsage } from '../src/sync/usageSync.ts';

function memTokens(): TokenStore & { v: Tokens | null } {
  const s = { v: null as Tokens | null, async get() { return s.v; }, async set(t: Tokens | null) { s.v = t; } };
  return s;
}
/** fetch que pode simular perda de rede antes ou depois de o pedido chegar ao servidor. */
function flakyFetch() {
  const ctl = { offline: false, dropResponseOnce: false, calls: 0 };
  const f: typeof fetch = async (input, init) => {
    ctl.calls++;
    if (ctl.offline) throw new TypeError('Network request failed');
    const res = await fetch(input, init);
    if (ctl.dropResponseOnce) {
      ctl.dropResponseOnce = false;
      throw new TypeError('Network request failed');
    }
    return res;
  };
  return { f, ctl };
}

test('fluxo completo: registo → sessão → catálogo → registar → histórico → desfazer → logout', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    const { f } = flakyFetch();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: f, sleep: async () => undefined }));
    const states: SessionState['status'][] = [];
    let cache: { user: never; settings: never } | null = null;
    const session = createSession(api, tokens, { load: async () => cache, save: async (v) => void (cache = v as never) }, (s) => states.push(s.status));

    await session.bootstrap();
    assert.equal(session.state.status, 'signedOut');
    await assert.rejects(session.login('841234567', 'errada123'), (e: ApiError) => e.code === 'INVALID_CREDENTIALS');
    await session.register({ name: 'Armenio', phone: '84 123 4567', password: 'segura123', operator: 'vodacom' });
    assert.equal(session.state.status, 'signedIn');

    const cat = await api.catalog();
    assert.equal(cat!.packages.filter((p) => !p.retired).length, 53);

    const t0 = Date.now();
    const chk = await api.records.check('v-semanal200', t0 - 2 * H);
    assert.equal(chk.conflict, null);
    const a = await api.records.create({ packageId: 'v-semanal200', activatedAt: t0 - 2 * D, mode: 'new', source: 'onboarding' }, uid());
    const conflict = await api.records.check('v-semanal200', t0 - H);
    assert.equal(conflict.conflict!.id, a.record.id);
    const b = await api.records.create({ packageId: 'v-semanal200', activatedAt: t0 - H, mode: 'replace', source: 'catalog' }, uid());
    assert.deepEqual(b.replaced, [a.record.id]);
    await api.records.remove(b.record.id); // Desfazer
    const list = await api.records.list();
    assert.equal(list.records.length, 1);
    assert.equal(list.records[0]!.status, 'active');

    await session.logout();
    assert.equal(tokens.v, null);
    assert.equal(cache, null);
    await assert.rejects(api.me.get(), (e: ApiError) => e.kind === 'auth');
    assert.deepEqual(states, ['signedOut', 'signedIn', 'signedOut']);
  } finally {
    await srv.close();
  }
});

test('token expirado é renovado de forma transparente (pedidos paralelos partilham um só refresh)', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    const { f, ctl } = flakyFetch();
    let expired = 0;
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: f, sleep: async () => undefined, onSessionExpired: () => expired++ }));
    const r = await api.auth.register({ name: 'A', phone: '841111111', password: 'segura123', operator: 'tmcel' }).catch(() => null);
    assert.equal(r, null, 'nome curto → validação');
    const ok = await api.auth.register({ name: 'Ana', phone: '841111111', password: 'segura123', operator: 'tmcel' });
    await tokens.set(ok.tokens);
    const firstRefresh = ok.tokens.refreshToken;

    srv.clock.t += 16 * 60_000; // access token expira no servidor
    ctl.calls = 0;
    const [m1, m2, m3] = await Promise.all([api.me.get(), api.records.list(), api.insights.list()]);
    assert.equal(m1.user.name, 'Ana');
    assert.ok(m2.records && m3.insights);
    assert.notEqual(tokens.v!.refreshToken, firstRefresh, 'rodou o refresh token');
    assert.ok(ctl.calls <= 7, `3 pedidos + 1 refresh + 3 repetições, foram ${ctl.calls}`);

    srv.clock.t += 31 * D; // refresh também expira → sessão terminada
    await assert.rejects(api.me.get(), (e: ApiError) => e.code === 'SESSION_EXPIRED');
    assert.equal(expired, 1);
    assert.equal(tokens.v, null);
  } finally {
    await srv.close();
  }
});

test('rede: resposta perdida + repetição não duplica; offline com fila; sincroniza ao voltar', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    const { f, ctl } = flakyFetch();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: f, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Rui', phone: '842222222', password: 'segura123', operator: 'vodacom' })).tokens);
    const t0 = Date.now();

    // o servidor grava mas a resposta perde-se → o cliente repete com a mesma chave
    ctl.dropResponseOnce = true;
    const key = uid();
    const r = await api.records.create({ packageId: 'v-diario20', activatedAt: t0 - 3 * H, mode: 'new', source: 'catalog' }, key);
    assert.equal(r.idempotent, true);
    assert.equal((await api.records.list()).records.length, 1, 'sem duplicado');

    // offline: erro tipado com mensagem para o utilizador
    ctl.offline = true;
    await assert.rejects(api.records.list(), (e: ApiError) => e.kind === 'network' && /Sem ligação/.test(e.message));

    // fila offline
    let stored: OutboxOp[] = [];
    const outbox = createOutbox(api, { load: async () => stored, save: async (o) => void (stored = [...o]) });
    const tempId = 'tmp-' + uid();
    await outbox.enqueue({ id: uid(), at: t0, type: 'createRecord', tempId, body: { packageId: 'v-semanal200', activatedAt: t0 - H, mode: 'new', source: 'catalog' } });
    await outbox.enqueue({ id: uid(), at: t0, type: 'reading', recordId: tempId, remainingGb: 5.5, source: 'manual' });
    await outbox.enqueue({ id: uid(), at: t0, type: 'deleteRecord', recordId: r.record.id });
    const tmp2 = 'tmp-' + uid();
    await outbox.enqueue({ id: uid(), at: t0, type: 'createRecord', tempId: tmp2, body: { packageId: 'v-hora5', activatedAt: t0, mode: 'new', source: 'catalog' } });
    await outbox.enqueue({ id: uid(), at: t0, type: 'deleteRecord', recordId: tmp2 });
    assert.equal(await outbox.size(), 3, 'criar+apagar offline cancelam-se');
    const off = await outbox.flush();
    assert.equal(off.sent, 0);
    assert.equal(off.remaining, 3);
    assert.equal(stored.length, 3, 'fila persistida');
    const opt = optimisticRecord(tempId, 'v-semanal200', t0 - H, { gb: 6.5, price: 200, days: 7, hours: null, unlimitedValidity: false }, 'catalog');
    assert.equal(opt.pending, true);

    // volta a rede (nova instância — como depois de reiniciar a app)
    ctl.offline = false;
    const outbox2 = createOutbox(api, { load: async () => stored, save: async (o) => void (stored = [...o]) });
    const res = await outbox2.flush();
    assert.equal(res.sent, 3);
    assert.equal(res.remaining, 0);
    const final = await api.records.list();
    assert.equal(final.records.length, 1);
    assert.equal(final.records[0]!.id, res.idMap[tempId]);
    assert.equal(final.records[0]!.usedGb, 1.005, 'leitura aplicada ao registo criado offline (6,505 − 5,5)');
    // repetir o flush (ex.: app fechada a meio) não volta a criar
    assert.equal((await outbox2.flush()).sent, 0);

    // operação inválida é descartada e reportada, não bloqueia a fila
    await outbox2.enqueue({ id: uid(), at: t0, type: 'createRecord', tempId: 'x', body: { packageId: 'v-diario20', activatedAt: t0 + 5 * H, mode: 'new', source: 'catalog' } });
    const bad = await outbox2.flush();
    assert.equal(bad.failed.length, 1);
    assert.match(bad.failed[0]!.error.message, /futuro/);
    assert.equal(await outbox2.size(), 0);
  } finally {
    await srv.close();
  }
});

test('sessão: arranque sem rede usa o perfil em cache; respostas inesperadas não rebentam', async () => {
  const srv = await start({ t: Date.now() });
  try {
    const tokens = memTokens();
    const { f, ctl } = flakyFetch();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: f, sleep: async () => undefined }));
    let cache: unknown = null;
    const pc = { load: async () => cache as never, save: async (v: unknown) => void (cache = v) };
    const s1 = createSession(api, tokens, pc, () => undefined);
    await s1.register({ name: 'Sara', phone: '843333333', password: 'segura123', operator: 'movitel' });
    ctl.offline = true;
    const s2 = createSession(api, tokens, pc, () => undefined);
    await s2.bootstrap();
    assert.equal(s2.state.status, 'signedIn');
    assert.equal(s2.state.status === 'signedIn' && s2.state.offline, true);
    ctl.offline = false;

    const html: typeof fetch = async () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
    const api2 = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: html, sleep: async () => undefined }));
    await assert.rejects(api2.records.list(), (e: ApiError) => e.kind === 'server' && /indisponível/.test(e.message));
    const garbage: typeof fetch = async () => new Response('not json', { status: 200 });
    const api3 = endpoints(createClient({ baseUrl: srv.base, tokens, fetchImpl: garbage, sleep: async () => undefined }));
    await assert.rejects(api3.me.get(), (e: ApiError) => e.code === 'UNEXPECTED');
  } finally {
    await srv.close();
  }
});

test('sincronização de consumo: incremental, reenvia as últimas horas, alimenta o histórico', async () => {
  const now = Date.now();
  const srv = await start({ t: now });
  try {
    const tokens = memTokens();
    const api = endpoints(createClient({ baseUrl: srv.base, tokens, sleep: async () => undefined }));
    await tokens.set((await api.auth.register({ name: 'Tó', phone: '844444444', password: 'segura123', operator: 'vodacom' })).tokens);
    const rec = await api.records.create({ packageId: 'v-semanal200', activatedAt: now - 2 * D, mode: 'new', source: 'catalog' }, uid());
    const h0 = Math.floor(now / H) * H;
    const src = {
      async hourlyByApp(from: number, to: number): Promise<UsageBucket[]> {
        const out: UsageBucket[] = [];
        for (let h = Math.max(from, h0 - 47 * H); h < Math.min(to, h0 + H); h += H) out.push({ hour: h, packageName: 'com.google.android.youtube', label: 'YouTube', fgBytes: 20 * 1024 ** 2, bgBytes: 0 });
        return out;
      },
    };
    let cur: number | null = null;
    const cursor = { load: async () => cur, save: async (h: number) => void (cur = h) };
    const s1 = await syncUsage(api, src, cursor, now);
    assert.equal(s1.sent, 48);
    assert.equal(cur, h0);
    const s2 = await syncUsage(api, src, cursor, now);
    assert.equal(s2.sent, 4, 'só as últimas horas');
    const apps = await api.usage.apps(now - 7 * D, now + H);
    assert.equal(apps.apps[0]!.label, 'YouTube');
    const r = await api.records.get(rec.record.id);
    assert.ok(Math.abs(r.record.usedGb - (48 * 20) / 1024) < 0.002);
    const hm = await api.usage.heatmap(now - 7 * D, now + H);
    assert.equal(hm.mb.flat().reduce((s, v) => s + v, 0), 48 * 20);
  } finally {
    await srv.close();
  }
});
