import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, register } from './helpers.ts';

test('registo, login, /me e validações', async () => {
  const api = await start();
  try {
    const bad = await api.call('POST', '/v1/auth/register', { body: { name: 'A', phone: '12345', password: 'curta', operator: 'xpto' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION');
    assert.deepEqual(Object.keys(bad.body.error.details).sort(), ['name', 'operator', 'password', 'phone']);

    const { token, user } = await register(api, '+258 84 123 4567');
    assert.equal(user.phone, '841234567');
    assert.equal(user.phoneMasked, '84 ••• 45 67');
    assert.equal('password_hash' in user, false);

    const dup = await api.call('POST', '/v1/auth/register', { body: { name: 'Outro', phone: '841234567', password: 'segura123', operator: 'tmcel' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'PHONE_TAKEN');

    const me = await api.call('GET', '/v1/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.name, 'Armenio Houane');
    assert.equal(me.body.settings.timeZone, 'Africa/Maputo');

    const wrong = await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'errada123' } });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');
    const unknown = await api.call('POST', '/v1/auth/login', { body: { phone: '849999999', password: 'segura123' } });
    assert.equal(unknown.body.error.message, wrong.body.error.message, 'mesma mensagem: não revela se o número existe');

    const ok = await api.call('POST', '/v1/auth/login', { body: { phone: '84 123 4567', password: 'segura123' } });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.tokens.accessToken);
  } finally {
    await api.close();
  }
});

test('proteção: sem token, token adulterado, token expirado, segredo diferente', async () => {
  const api = await start();
  try {
    assert.equal((await api.call('GET', '/v1/me')).status, 401);
    const { token } = await register(api);
    const [v, p, s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'outro', sid: 'x', exp: Date.now() * 2 })).toString('base64url');
    assert.equal((await api.call('GET', '/v1/me', { token: `${v}.${forged}.${s}` })).status, 401);
    assert.equal((await api.call('GET', '/v1/me', { token: `${v}.${p}.${s}x` })).status, 401);
    api.clock.t += 16 * 60_000;
    const exp = await api.call('GET', '/v1/me', { token });
    assert.equal(exp.status, 401);
    assert.equal(exp.body.error.code, 'TOKEN_EXPIRED');
  } finally {
    await api.close();
  }
  const other = await start({ secret: 'y'.repeat(40) });
  try {
    const a = await register(other);
    assert.equal((await other.call('GET', '/v1/me', { token: a.token })).status, 200);
  } finally {
    await other.close();
  }
});

test('refresh: rotação, reutilização revoga a família, logout invalida o access token', async () => {
  const api = await start();
  try {
    const { token, refresh } = await register(api);
    const r1 = await api.call('POST', '/v1/auth/refresh', { body: { refreshToken: refresh } });
    assert.equal(r1.status, 200);
    const t2 = r1.body.tokens;
    assert.notEqual(t2.refreshToken, refresh);
    // reutilizar o refresh antigo (roubo) → 401 e revoga também o novo
    const reuse = await api.call('POST', '/v1/auth/refresh', { body: { refreshToken: refresh } });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.body.error.code, 'SESSION_REVOKED');
    assert.equal((await api.call('POST', '/v1/auth/refresh', { body: { refreshToken: t2.refreshToken } })).status, 401);
    assert.equal((await api.call('GET', '/v1/me', { token: t2.accessToken })).status, 401, 'access token da família revogada deixa de valer');
    void token;

    const login = await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'segura123' } });
    const at = login.body.tokens.accessToken;
    assert.equal((await api.call('POST', '/v1/auth/logout', { token: at })).status, 204);
    assert.equal((await api.call('GET', '/v1/me', { token: at })).status, 401);
    assert.equal((await api.call('POST', '/v1/auth/refresh', { body: { refreshToken: login.body.tokens.refreshToken } })).status, 401);

    const l2 = await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'segura123' } });
    api.clock.t += 31 * 24 * 3600_000;
    const old = await api.call('POST', '/v1/auth/refresh', { body: { refreshToken: l2.body.tokens.refreshToken } });
    assert.equal(old.body.error.code, 'SESSION_EXPIRED');
  } finally {
    await api.close();
  }
});

test('bloqueio após 5 tentativas falhadas (15 min)', async () => {
  const api = await start();
  try {
    await register(api);
    for (let i = 0; i < 5; i++) assert.equal((await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'errada000' } })).status, 401);
    const locked = await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'segura123' } });
    assert.equal(locked.status, 429, 'mesmo com a palavra-passe certa');
    api.clock.t += 16 * 60_000;
    assert.equal((await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'segura123' } })).status, 200);
  } finally {
    await api.close();
  }
});

test('mudar palavra-passe termina as outras sessões; sessões listam e revogam', async () => {
  const api = await start();
  try {
    const a = await register(api);
    const b = await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'segura123', device: 'Tablet' } });
    const s = await api.call('GET', '/v1/me/sessions', { token: a.token });
    assert.equal(s.body.sessions.length, 2);
    assert.equal(s.body.sessions.filter((x: { current: boolean }) => x.current).length, 1);
    const wrongCur = await api.call('POST', '/v1/me/password', { token: a.token, body: { currentPassword: 'nada1234', newPassword: 'novasenha9' } });
    assert.equal(wrongCur.status, 400);
    assert.equal((await api.call('POST', '/v1/me/password', { token: a.token, body: { currentPassword: 'segura123', newPassword: 'novasenha9' } })).status, 204);
    assert.equal((await api.call('GET', '/v1/me', { token: b.body.tokens.accessToken })).status, 401);
    assert.equal((await api.call('GET', '/v1/me', { token: a.token })).status, 200);
    assert.equal((await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'novasenha9' } })).status, 200);
  } finally {
    await api.close();
  }
});

test('robustez HTTP: JSON inválido, tipo errado, corpo grande, rota/método inexistente, cabeçalhos', async () => {
  const api = await start();
  try {
    const inv = await api.call('POST', '/v1/auth/login', { rawBody: '{nope', headers: { 'content-type': 'application/json' } });
    assert.equal(inv.status, 400);
    assert.equal(inv.body.error.code, 'INVALID_JSON');
    assert.equal((await api.call('POST', '/v1/auth/login', { rawBody: 'a=b', headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await api.call('POST', '/v1/auth/login', { rawBody: JSON.stringify({ x: 'a'.repeat(300_000) }), headers: { 'content-type': 'application/json' } })).status, 413);
    assert.equal((await api.call('GET', '/v1/nada')).status, 404);
    assert.equal((await api.call('DELETE', '/v1/catalog')).status, 405);
    const h = await api.call('GET', '/health');
    assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(h.headers.get('x-request-id'));
    assert.equal(h.headers.get('access-control-allow-origin'), null);
  } finally {
    await api.close();
  }
});

test('CORS: só origens configuradas; permite os cabeçalhos usados pela app', async () => {
  const api = await start();
  try {
    api.cfg.corsOrigins.push('https://app.datasense.co.mz');
    const pre = await api.call('OPTIONS', '/v1/catalog', { headers: { origin: 'https://app.datasense.co.mz', 'access-control-request-headers': 'if-none-match' } });
    assert.equal(pre.status, 204);
    for (const h of ['authorization', 'idempotency-key', 'if-none-match']) assert.match(pre.headers.get('access-control-allow-headers')!, new RegExp(h));
    const other = await api.call('GET', '/health', { headers: { origin: 'https://malicioso.example' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null);
  } finally {
    await api.close();
  }
});

test('caminhos com “/” final também funcionam (cliente React Native)', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    assert.equal((await api.call('GET', '/v1/me/', { token })).status, 200);
    assert.equal((await api.call('GET', '/v1/records/?status=loss', { token })).status, 200);
    assert.equal((await api.call('GET', '/health/')).status, 200);
  } finally {
    await api.close();
  }
});
