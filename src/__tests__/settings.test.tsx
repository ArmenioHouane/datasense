import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { call, createAccount, drain, renderApp, resetDevice, seedHistory, signInAs, waitForText } from './helpers';
import { useSessionStore } from '@/store/session';
import { useDataStore } from '@/store/data';

beforeEach(() => resetDevice());
afterEach(() => drain());

test('Conta: tema escuro e perfil gravados na conta; validação do email', async () => {
  const a = await createAccount('Joana Martins');
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Joana', 10000);
  fireEvent.press(screen.getByTestId('avatar'));
  await waitForText('Editar perfil');
  fireEvent.press(screen.getByTestId('theme-dark'));
  await waitForText('Tema: escuro', 8000);
  expect((await call('GET', '/v1/me', a.token)).body.settings.theme).toBe('dark');
  fireEvent.press(screen.getByTestId('edit-profile'));
  fireEvent.changeText(await screen.findByTestId('pf-email'), 'mau-email');
  fireEvent.press(screen.getByTestId('pf-save'));
  await waitForText('Email inválido', 8000);
  fireEvent.changeText(screen.getByTestId('pf-email'), 'joana@exemplo.co.mz');
  fireEvent.changeText(screen.getByTestId('pf-name'), 'Joana M. Martins');
  fireEvent.press(screen.getByTestId('pf-save'));
  await waitForText('Perfil atualizado', 8000);
  const me = (await call('GET', '/v1/me', a.token)).body.user;
  expect([me.name, me.email]).toEqual(['Joana M. Martins', 'joana@exemplo.co.mz']);
});

test('Definições: pesquisa, unidades, cor, alertas e limiar gravados no servidor; feedback guardado', async () => {
  const a = await createAccount();
  await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('avatar'));
  fireEvent.press(await screen.findByTestId('acct-Settings'));
  await waitForText('Palavra-passe e dispositivos com sessão', 8000);
  fireEvent.changeText(screen.getByTestId('set-search'), 'tema');
  await waitForText('Aparência');
  expect(screen.queryByText('Operadora e SIM')).toBeNull();
  fireEvent.changeText(screen.getByTestId('set-search'), 'xyz');
  await waitForText('Sem resultados');
  fireEvent.changeText(screen.getByTestId('set-search'), '');
  fireEvent.press(screen.getByTestId('set-unidades'));
  fireEvent.press(await screen.findByTestId('unit-mb'));
  await waitFor(async () => expect((await call('GET', '/v1/me', a.token)).body.settings.unit).toBe('mb'), { timeout: 8000 });
  fireEvent.press(screen.getByText('OK'));
  fireEvent.press(screen.getByTestId('set-aparência'));
  fireEvent.press(await screen.findByTestId('seed-green'));
  await waitFor(async () => expect((await call('GET', '/v1/me', a.token)).body.settings.seed).toBe('green'), { timeout: 8000 });
  fireEvent.press(screen.getByTestId('back'));
  fireEvent.press(await screen.findByTestId('set-notificações'));
  fireEvent.press(await screen.findByTestId('al-night'));
  await waitFor(async () => expect((await call('GET', '/v1/me', a.token)).body.settings.alerts.night).toBe(true), { timeout: 8000 });
  fireEvent.press(screen.getByTestId('back'));
  fireEvent.press(await screen.findByTestId('set-ajuda'));
  fireEvent.press(await screen.findByTestId('fb-prices'));
  fireEvent.changeText(screen.getByTestId('fb-message'), 'O Diário 20 passou a 25 MT');
  fireEvent.press(screen.getByTestId('fb-send'));
  await waitForText('Obrigado! Feedback enviado', 8000);
});

test('Segurança: mudar palavra-passe (erro e sucesso) e apagar histórico com Desfazer', async () => {
  const a = await createAccount();
  await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('avatar'));
  fireEvent.press(await screen.findByTestId('acct-SettingsPrivacy'));
  await waitForText('Dispositivos com sessão', 8000);
  await waitForText('Este dispositivo');
  fireEvent.press(screen.getByTestId('change-password'));
  fireEvent.changeText(await screen.findByTestId('pw-current'), 'errada111');
  fireEvent.changeText(screen.getByTestId('pw-new'), 'novasenha9');
  fireEvent.press(screen.getByTestId('pw-save'));
  await waitForText('A palavra-passe atual está incorreta', 8000);
  fireEvent.changeText(screen.getByTestId('pw-current'), a.password);
  fireEvent.press(screen.getByTestId('pw-save'));
  await waitForText('Palavra-passe alterada · outras sessões terminadas', 8000);
  expect((await call('POST', '/v1/auth/login', undefined, { phone: a.phone, password: 'novasenha9' })).status).toBe(200);

  fireEvent.press(screen.getByTestId('wipe'));
  fireEvent.press(await screen.findByTestId('wipe-ok'));
  await waitForText('A apagar o histórico…');
  fireEvent.press(screen.getByTestId('snackbar-action')); // Desfazer
  await waitForText('Cancelado');
  await new Promise((r) => setTimeout(r, 5500));
  expect((await call('GET', '/v1/records', a.token)).body.records).toHaveLength(4);
  fireEvent.press(screen.getByTestId('wipe'));
  fireEvent.press(await screen.findByTestId('wipe-ok'));
  await waitForText('Dados apagados', 9000);
  expect((await call('GET', '/v1/records', a.token)).body.records).toHaveLength(0);
}, 40000);

test('Apagar conta exige a palavra-passe e termina a sessão', async () => {
  const a = await createAccount();
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  fireEvent.press(screen.getByTestId('avatar'));
  fireEvent.press(await screen.findByTestId('acct-SettingsPrivacy'));
  fireEvent.press(await screen.findByTestId('delete-account'));
  fireEvent.changeText(await screen.findByTestId('delete-password'), 'errada000');
  fireEvent.press(screen.getByTestId('delete-account-ok'));
  await waitForText('Incorreta', 8000);
  fireEvent.changeText(screen.getByTestId('delete-password'), a.password);
  fireEvent.press(screen.getByTestId('delete-account-ok'));
  await waitForText('Compra internet de olhos abertos', 10000);
  expect((await call('POST', '/v1/auth/login', undefined, { phone: a.phone, password: a.password })).status).toBe(401);
  expect(useSessionStore.getState().status).toBe('signedOut');
});

test('Sem rede: mostra os últimos dados, regista em fila e sincroniza quando a rede volta', async () => {
  const a = await createAccount();
  await seedHistory(a);
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);
  await waitForText('Semanal 200');
  const realFetch = global.fetch;
  global.fetch = (async () => {
    throw new TypeError('Network request failed');
  }) as typeof fetch;
  try {
    fireEvent.press(screen.getByTestId('tab-Packages'));
    await waitFor(() => expect(screen.getByTestId('status-banner')).toHaveTextContent(/Sem ligação/), { timeout: 10000 });
    await waitForText('800 MZN'); // dados em cache continuam visíveis
    fireEvent.press(screen.getByTestId('fab-pk'));
    fireEvent.press(await screen.findByTestId('pk-v-diario20', {}, { timeout: 8000 }).catch(async () => { fireEvent.press(screen.getByTestId('cc-Diário')); return screen.findByTestId('pk-v-diario20'); }));
    fireEvent.press(screen.getByTestId('cat-next'));
    fireEvent.press(await screen.findByTestId('review'));
    await waitFor(() => expect(screen.queryByText('A verificar pacotes ativos…')).toBeNull(), { timeout: 12000 });
    fireEvent.press(screen.getByTestId('confirm'));
    await waitForText('Guardado sem ligação', 8000);
    await waitForText('Sem ligação: será enviado quando a rede voltar', 8000);
    await waitForText('Por sincronizar');
    expect(useDataStore.getState().pendingOps).toHaveLength(1);
    expect((await (async () => { global.fetch = realFetch; const r = await call('GET', '/v1/records', a.token); global.fetch = (async () => { throw new TypeError('x'); }) as typeof fetch; return r; })()).body.records).toHaveLength(4);
  } finally {
    global.fetch = realFetch;
  }
  await useDataStore.getState().flush();
  await waitForText('1 alteração sincronizada', 8000);
  const list = await call('GET', '/v1/records', a.token);
  expect(list.body.records).toHaveLength(5);
  expect(list.body.records.some((r: { packageId: string }) => r.packageId === 'v-diario20')).toBe(true);
  await waitFor(() => expect(screen.queryByText('Por sincronizar')).toBeNull(), { timeout: 8000 });
}, 60000);
