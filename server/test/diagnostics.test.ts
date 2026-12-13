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
  } finally {
    await api.close();
  }
});
