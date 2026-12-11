import { createAccount, drain, renderApp, resetDevice, seedHistory, signInAs, waitForText, settle } from './helpers';
beforeEach(() => resetDevice());
afterEach(() => drain());
test('Início não fica em ciclo de pedidos', async () => {
  const a = await createAccount();
  await seedHistory(a);
  await signInAs(a);
  const real = global.fetch;
  const paths: string[] = [];
  global.fetch = ((i: RequestInfo, init?: RequestInit) => { paths.push(String(i).replace(/^https?:\/\/[^/]+/, '').split('?')[0]!); return real(i, init); }) as typeof fetch;
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  await settle(1500);
  const n = paths.length;
  await settle(3000);
  global.fetch = real;
  console.log('pedidos ao abrir:', n, 'nos 3 s seguintes:', paths.length - n, [...new Set(paths)].join(' '));
  expect(paths.length - n).toBe(0);
});
