import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.ts';

const ok = { appVersion: '1.0.0', platform: 'android', model: 'Pixel 9', events: [{ area: 'sync', message: 'falhou', at: 1765000000000 }] };

test('diagnóstico anónimo: aceita relatório válido (204) e rejeita inválidos', async () => {
  const api = await start();
  try {
    const r = await api.call('POST', '/v1/diagnostics', { body: ok });
    assert.equal(r.status, 204);
    const bad = await api.call('POST', '/v1/diagnostics', { body: { ...ok, events: [{ area: 'x', message: 'y'.repeat(301), at: 1 }] } });
    assert.equal(bad.status, 400);
    const many = await api.call('POST', '/v1/diagnostics', { body: { ...ok, events: Array.from({ length: 21 }, () => ok.events[0]) } });
    assert.equal(many.status, 400);
    const noBody = await api.call('POST', '/v1/diagnostics', { rawBody: '' });
    assert.equal(noBody.status, 400);
    // sem DIAGNOSTICS_TOKEN configurado, o endpoint de leitura fica fechado (404)
    assert.equal((await api.call('GET', '/v1/diagnostics/recent')).status, 404);
  } finally {
    await api.close();
  }
});

test('diagnóstico: GET /v1/diagnostics/recent exige DIAGNOSTICS_TOKEN e devolve os mais recentes', async () => {
  const api = await start({ diagnosticsToken: 'segredo-diag-123' });
  try {
    assert.equal((await api.call('GET', '/v1/diagnostics/recent')).status, 401);
    assert.equal((await api.call('GET', '/v1/diagnostics/recent', { headers: { authorization: 'Bearer errado' } })).status, 401);
    await api.call('POST', '/v1/diagnostics', { body: { ...ok, model: 'A' } });
    await api.call('POST', '/v1/diagnostics', { body: { ...ok, model: 'B' } });
    const r = await api.call('GET', '/v1/diagnostics/recent?limit=1', { headers: { authorization: 'Bearer segredo-diag-123' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 2);
    assert.equal(r.body.reports.length, 1);
    assert.equal(r.body.reports[0].model, 'B');
    const r2 = await api.call('GET', '/v1/diagnostics/recent', { headers: { 'x-diagnostics-token': 'segredo-diag-123' } });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.reports.length, 2);
  } finally {
    await api.close();
  }
});
