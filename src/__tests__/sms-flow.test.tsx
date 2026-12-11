/**
 * Leitura de SMS no Android, de ponta a ponta: caixa de entrada (módulo nativo simulado com
 * SMS realistas) → interpretação no telemóvel → confirmação → gravado no servidor real.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { PermissionsAndroid } from 'react-native';
import { call, createAccount, drain, renderApp, resetDevice, signInAs, waitForText, H } from './helpers';
import { useSmsStore } from '@/store/sms';

// O módulo nativo é criado dentro da fábrica (os imports são içados antes do resto do ficheiro).
// A fábrica corre quando device.ts o importa — antes de device.ts ler Platform.OS — por isso o Android é definido aqui.
jest.mock('../../modules/datasense-native', () => {
  const { Platform: P } = jest.requireActual('react-native');
  Object.defineProperty(P, 'OS', { get: () => 'android', configurable: true });
  return {
    __esModule: true,
    default: {
      readSms: jest.fn(),
      hasUsageAccess: jest.fn(() => true),
      openUsageAccessSettings: jest.fn(),
      openAppSettings: jest.fn(async () => true),
      getHourlyByApp: jest.fn(async () => []),
      getSimCards: jest.fn(async () => []),
      sendUssd: jest.fn(),
      getInitialSharedText: jest.fn(() => null),
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    },
  };
});
const mockNative = jest.requireMock('../../modules/datasense-native').default as { readSms: jest.Mock };
const mockInbox: { id: number; sender: string | null; body: string | null; date: number }[] = [];

let smsGranted = true;
beforeEach(async () => {
  await resetDevice();
  useSmsStore.setState({ enabled: false, handled: [], detections: [], permission: 'unknown', promptDismissed: false, lastScanAt: null });
  mockInbox.length = 0;
  mockNative.readSms.mockImplementation(async (since: number) => mockInbox.filter((m) => m.date > since));
  smsGranted = true;
  jest.spyOn(PermissionsAndroid, 'check').mockImplementation(async (p) => (p === PermissionsAndroid.PERMISSIONS.READ_SMS ? smsGranted : true));
  jest.spyOn(PermissionsAndroid, 'request').mockImplementation(async (p) => (p === PermissionsAndroid.PERMISSIONS.READ_SMS ? (smsGranted ? 'granted' : 'denied') : 'granted'));
});
afterEach(drain);

test('SMS reais → pacote e saldo propostos → confirmados → gravados no servidor; o resto é ignorado', async () => {
  const a = await createAccount('Armenio Houane', 'vodacom');
  const now = Date.now();
  const sem = await call('POST', '/v1/records', a.token, { packageId: 'v-semanal200', activatedAt: now - 3 * 24 * H, mode: 'new' });
  const t1 = now - 2 * H;
  mockInbox.push(
    { id: 101, sender: 'Vodacom', body: 'Caro cliente, o pacote Diário 20 foi activado com sucesso. Tem 680MB válidos por 1 dia.', date: t1 },
    { id: 102, sender: 'Vodacom', body: 'Saldo de dados: 2.70GB. Saldo: 15MT', date: now - H },
    { id: 103, sender: 'Vodacom', body: 'Aproveita! Mensal 500: 16.2GB por 500MT. Marca *111# opção 5.', date: now - 3 * H },
    { id: 104, sender: 'M-PESA', body: 'Confirmado ABC. Transferiste 200.00MT para 841234567. M-Pesa', date: now - 4 * H },
    { id: 105, sender: 'Vodacom', body: 'Saldo insuficiente para activar o pacote Semanal 100.', date: now - 5 * H },
    { id: 106, sender: '+258841112233', body: 'tens 1GB para me passar?', date: now - 6 * H },
  );
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Armenio', 10000);

  // Convite → autorização → leitura da caixa de entrada
  fireEvent.press(await screen.findByTestId('sms-enable', {}, { timeout: 8000 }));
  await waitForText('Nas tuas SMS', 8000);
  await waitForText('Diário 20');
  await waitForText('Saldo: 2,70 GB');
  expect(screen.queryByTestId('det-103')).toBeNull();
  expect(screen.queryByTestId('det-104')).toBeNull();
  expect(screen.queryByTestId('det-105')).toBeNull();
  expect(screen.queryByTestId('det-106')).toBeNull();

  // Registar a ativação → servidor tem o Diário 20 com a hora da SMS
  fireEvent.press(screen.getByTestId('det-accept-101'));
  await waitForText('Diário 20 registado a partir da SMS', 8000);
  const list = await call('GET', '/v1/records', a.token);
  const d20 = list.body.records.find((r: { packageId: string }) => r.packageId === 'v-diario20');
  expect(d20).toBeTruthy();
  expect(d20.activatedAt).toBe(t1);
  expect(d20.source).toBe('sms');

  // Aplicar o saldo → leitura no Semanal 200
  fireEvent.press(screen.getByTestId('det-accept-102'));
  await waitForText('Saldo atualizado a partir da SMS', 8000);
  const r = await call('GET', `/v1/records/${sem.body.record.id}`, a.token);
  expect(r.body.record.usedGb).toBeCloseTo(6.505 - 2.7, 2);

  // Nova leitura: nada repetido (registado + tratado)
  await useSmsStore.getState().scan();
  expect(useSmsStore.getState().detections).toEqual([]);
  // Confirmar a mesma SMS outra vez (ex.: noutro telemóvel) não duplica: chave de idempotência = SMS
  const again = await call('POST', '/v1/records', a.token, { packageId: 'v-diario20', activatedAt: t1, mode: 'accumulate' });
  expect(again.status).toBe(409);
});

test('SMS ambígua: o utilizador escolhe o pacote; autorização recusada mostra alternativa', async () => {
  const a = await createAccount('Rita', 'vodacom');
  const t1 = Date.now() - H;
  mockInbox.push({ id: 201, sender: 'Vodacom', body: 'Activaste 172MB por 5MT com sucesso, válido 1 dia.', date: t1 });
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Rita', 10000);
  fireEvent.press(await screen.findByTestId('sms-enable', {}, { timeout: 8000 }));
  await waitForText('A SMS não indica o nome. Qual destes?', 8000);
  fireEvent.press(screen.getByTestId('cand-v-whatsapp5'));
  fireEvent.press(screen.getByTestId('det-accept-201'));
  await waitForText('WhatsApp 5 registado a partir da SMS', 8000);
  await waitFor(async () => {
    const list = await call('GET', '/v1/records', a.token);
    expect(list.body.records.map((x: { packageId: string }) => x.packageId)).toEqual(['v-whatsapp5']);
  });

  // Retirar a autorização: a leitura pára e o utilizador é avisado
  smsGranted = false;
  mockNative.readSms.mockRejectedValueOnce(Object.assign(new Error('READ_SMS não concedida'), { code: 'ERR_PERMISSION' }));
  await useSmsStore.getState().scan();
  expect(useSmsStore.getState().enabled).toBe(false);
  expect(useSmsStore.getState().permission).toBe('denied');
});

test('SMS de ativação colada no registo: lê, encontra no catálogo e regista', async () => {
  const a = await createAccount('Tomé', 'tmcel');
  await signInAs(a);
  renderApp();
  await waitForText('Olá, Tomé', 10000);
  fireEvent.press(screen.getByTestId('fab'));
  fireEvent.press(await screen.findByTestId('paste', {}, { timeout: 8000 }));
  fireEvent.changeText(screen.getByTestId('sms-text'), 'NetGiro: Compra efectuada com sucesso. Recebeste 3800MB + 3800MB bónus (18h-6h) por 100MT. Validos por 7 dias.');
  fireEvent.press(screen.getByTestId('sms-read'));
  await waitForText('Encontrado no catálogo: NetGiro Semanal 100', 8000);
  fireEvent.press(screen.getByTestId('scan-use'));
  await waitForText('INDICA A HORA', 8000);
});
