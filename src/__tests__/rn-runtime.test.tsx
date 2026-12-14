/**
 * Regressões de ambiente: o telemóvel corre Hermes com as implementações do React Native
 * (não as do Node usadas no resto dos testes). Aqui forçamos as do React Native.
 */
import { buildUrl, createClient } from '@/api/client';
import { endpoints } from '@/api/endpoints';
import type { Tokens } from '@/api/types';
import { API } from './helpers';
import { checkServer, normalizeServerUrl } from '@/rn/server';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { URL: RNURL } = require('react-native/Libraries/Blob/URL');

test('a implementação de URL do React Native acrescenta “/” — por isso não a usamos', () => {
  expect(new RNURL('http://10.0.2.2:8080/v1/me').toString()).toBe('http://10.0.2.2:8080/v1/me/');
  expect(buildUrl('http://10.0.2.2:8080/', '/v1/me')).toBe('http://10.0.2.2:8080/v1/me');
  expect(buildUrl('https://api.x.mz', '/v1/records', { status: 'loss', a: undefined, q: 'a b&c' })).toBe('https://api.x.mz/v1/records?status=loss&q=a%20b%26c');
});

test('com o URL do React Native como global, todas as rotas continuam a responder', async () => {
  const original = globalThis.URL;
  (globalThis as { URL: unknown }).URL = RNURL;
  try {
    let t: Tokens | null = null;
    const api = endpoints(createClient({ baseUrl: API, tokens: { get: async () => t, set: async (v) => void (t = v) }, sleep: async () => undefined }));
    const phone = '86' + String(Date.now()).slice(-7);
    t = (await api.auth.register({ name: 'Rita', phone, password: 'segura123', operator: 'movitel' })).tokens;
    expect((await api.me.get()).user.name).toBe('Rita');
    expect((await api.records.list('loss')).records).toEqual([]);
    expect((await api.catalog())!.packages.filter((p) => !p.retired).length).toBe(63);
    const now = Date.now();
    expect((await api.usage.apps(now - 86_400_000, now)).apps).toEqual([]);
  } finally {
    globalThis.URL = original;
  }
});


test('servidor configurável: normalização de endereços', () => {
  expect(normalizeServerUrl('192.168.1.20:8080')).toBe('http://192.168.1.20:8080');
  expect(normalizeServerUrl(' HTTP://10.0.2.2:8080/ ')).toBe('http://10.0.2.2:8080');
  expect(normalizeServerUrl('https://api.datasense.co.mz/v1x')).toBe('https://api.datasense.co.mz/v1x');
  expect(normalizeServerUrl('192.168.1.20:99999')).toBeNull();
  expect(normalizeServerUrl('ftp://x')).toBeNull();
  expect(normalizeServerUrl('não é url')).toBeNull();
  expect(normalizeServerUrl('')).toBeNull();
});

test('servidor configurável: teste de ligação real, endereço errado e serviço que não é DataSense', async () => {
  expect(await checkServer(API)).toMatchObject({ ok: true });
  expect(await checkServer('http://127.0.0.1:1', 1500)).toMatchObject({ ok: false });
  const notDs: typeof fetch = async () => new Response('<html>router</html>', { status: 200 });
  expect(await checkServer('http://192.168.1.1', 1500, notDs)).toEqual({ ok: false, message: 'O endereço responde, mas não é uma API DataSense.' });
});
