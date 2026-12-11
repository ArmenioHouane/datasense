import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API, call, createAccount, drain, renderApp, resetDevice, settle, signInAs, uniquePhone, waitForText } from './helpers';
import { useSessionStore } from '@/store/session';
import { resetTokenMemory } from '@/rn/storage';
import { useServerStore } from '@/rn/server';

beforeEach(() => resetDevice());
afterEach(() => drain());

test('criar conta → onboarding → registar o pacote atual → histórico; Desfazer apaga no servidor', async () => {
  renderApp();
  await waitForText('Compra internet de olhos abertos');
  for (let i = 0; i < 3; i++) {
    fireEvent.press(screen.getByTestId('welcome-next'));
    await settle(150);
  }
  await waitForText('Cria a tua conta');
  const phone = uniquePhone();
  fireEvent.changeText(screen.getByTestId('reg-name'), 'A');
  fireEvent.changeText(screen.getByTestId('reg-phone'), phone);
  fireEvent.changeText(screen.getByTestId('reg-password'), 'segura123');
  fireEvent.press(screen.getByTestId('reg-submit'));
  await waitForText('Indica o teu nome'); // validação do servidor, mostrada no campo
  fireEvent.changeText(screen.getByTestId('reg-name'), 'Armenio Houane');
  fireEvent.press(screen.getByTestId('reg-op-tmcel'));
  fireEvent.press(screen.getByTestId('reg-submit'));

  await waitForText('Acesso a dados de utilização', 10000);
  fireEvent.press(screen.getByTestId('usage-switch'));
  await waitForText('Continuar');
  fireEvent.press(screen.getByTestId('usage-continue'));
  await waitForText('Prepara o DataSense');
  fireEvent.press(await screen.findByTestId('notif-allow', {}, { timeout: 3000 }));
  await waitForText('2 de 4 autorizações concedidas.');
  fireEvent.press(screen.getByTestId('perm-continue'));

  await waitForText('Qual é a tua operadora?');
  fireEvent.press(await screen.findByTestId('pop-t-netgirosemanal100', {}, { timeout: 8000 }));
  fireEvent.press(screen.getByTestId('op-next'));
  await waitForText('INDICA A HORA');
  fireEvent.press(screen.getByTestId('review'));
  await waitForText('Confirmar registo');
  await waitFor(() => expect(screen.queryByText('A verificar pacotes ativos…')).toBeNull());
  fireEvent.press(screen.getByTestId('confirm'));
  await waitForText('Pacote registado');
  await waitForText('Registado · saldo acumulado', 6000).catch(async () => waitForText('NetGiro Semanal 100 registado', 6000));
  await waitForText('NetGiro Semanal 100');

  // Gravado no servidor
  const token = JSON.parse((await SecureStore.getItemAsync('ds.tokens.v1'))!).accessToken;
  let list = await call('GET', '/v1/records', token);
  expect(list.body.records).toHaveLength(1);
  expect(list.body.records[0].packageId).toBe('t-netgirosemanal100');
  expect((await call('GET', '/v1/me', token)).body.user.operator).toBe('tmcel');

  fireEvent.press(screen.getByTestId('snackbar-action')); // Desfazer
  await waitForText('Registo anulado');
  list = await call('GET', '/v1/records', token);
  expect(list.body.records).toHaveLength(0);
  expect(phone).toBeTruthy();
});

test('entrar: credenciais erradas mostram erro; certas abrem a app; terminar sessão revoga no servidor', async () => {
  const a = await createAccount('Rui Matsinhe');
  renderApp();
  await waitForText('Compra internet de olhos abertos');
  fireEvent.press(screen.getByTestId('welcome-login'));
  await waitForText('Entrar no DataSense');
  fireEvent.changeText(screen.getByTestId('login-phone'), a.phone);
  fireEvent.changeText(screen.getByTestId('login-password'), 'errada999');
  fireEvent.press(screen.getByTestId('login-submit'));
  await waitForText('Número ou palavra-passe incorretos');
  fireEvent.changeText(screen.getByTestId('login-password'), a.password);
  fireEvent.press(screen.getByTestId('login-submit'));
  await waitForText('Acesso a dados de utilização', 10000); // telemóvel novo → onboarding
  const token = JSON.parse((await SecureStore.getItemAsync('ds.tokens.v1'))!).accessToken;
  expect((await call('GET', '/v1/me', token)).status).toBe(200);
  await useSessionStore.getState().logout();
  await waitForText('Compra internet de olhos abertos');
  expect(await SecureStore.getItemAsync('ds.tokens.v1')).toBeNull();
  expect((await call('GET', '/v1/me', token)).status).toBe(401);
});

test('reabrir a app mantém a sessão e mostra os dados do servidor; sessão revogada volta ao início', async () => {
  const a = await createAccount('Sara Cossa');
  await call('POST', '/v1/records', a.token, { packageId: 'v-semanal200', activatedAt: Date.now() - 2 * 3_600_000 });
  await signInAs(a);
  const first = renderApp();
  await waitForText('Olá, Sara', 10000);
  await waitForText('Semanal 200');
  first.unmount();
  // “Reiniciar”: memória limpa, armazenamento mantém-se
  useSessionStore.setState({ status: 'loading', user: null, settings: null });
  resetTokenMemory();
  const second = renderApp();
  await waitForText('Olá, Sara', 10000);
  second.unmount();
  // Sessão terminada noutro dispositivo
  await call('POST', '/v1/auth/logout', a.token);
  useSessionStore.setState({ status: 'loading', user: null, settings: null });
  resetTokenMemory();
  renderApp();
  await waitForText('Compra internet de olhos abertos', 10000);
});

test('builds de teste: mudar o servidor no ecrã de entrada (validação, teste de ligação, persistência)', async () => {
  renderApp();
  await waitForText('Compra internet de olhos abertos');
  fireEvent.press(screen.getByTestId('welcome-login'));
  await waitForText('Entrar no DataSense');
  fireEvent.press(screen.getByTestId('server-open'));
  await waitForText('Servidor da API');
  fireEvent.changeText(screen.getByTestId('server-url'), 'isto não');
  await waitForText('Endereço inválido');
  fireEvent.changeText(screen.getByTestId('server-url'), '127.0.0.1:1');
  fireEvent.press(screen.getByTestId('server-save'));
  await waitForText(/Não foi possível ligar|Sem resposta/, 10000);
  expect(useServerStore.getState().url).toBe(API); // não muda para um servidor que não responde
  fireEvent.changeText(screen.getByTestId('server-url'), API.replace('http://', ''));
  fireEvent.press(screen.getByTestId('server-test'));
  await waitForText(/Servidor DataSense a responder/);
  fireEvent.press(screen.getByTestId('server-save'));
  await waitForText(/Ligado a 127\.0\.0\.1/);
  expect(await AsyncStorage.getItem('ds.server.v1')).toBeNull(); // é o do build → nada a guardar
});
