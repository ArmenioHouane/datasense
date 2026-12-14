/**
 * Caminhos Android do módulo nativo (o resto dos testes corre sem módulo nativo).
 * O módulo é simulado aqui; o comportamento Kotlin é testado à parte (ver README).
 */
import { Linking, PermissionsAndroid, Platform } from 'react-native';

const mockNative = {
  sendUssd: jest.fn(),
  getSimCards: jest.fn(),
  hasUsageAccess: jest.fn(() => true),
  openUsageAccessSettings: jest.fn(),
  openAppSettings: jest.fn(async () => true),
  getHourlyByApp: jest.fn(async () => []),
  getInitialSharedText: jest.fn(() => null),
  scheduleBackgroundSync: jest.fn(),
  cancelBackgroundSync: jest.fn(),
  getSnapshot: jest.fn((): unknown => null),
  scheduleSmsNightly: jest.fn(),
  cancelSmsNightly: jest.fn(),
  markSmsScanned: jest.fn(),
  getSmsNightlyStatus: jest.fn((): unknown => null),
  openBatterySettings: jest.fn(() => true),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
};
jest.mock('../../modules/datasense-native', () => ({ __esModule: true, default: mockNative }));

// device.ts lê Platform.OS ao carregar: definir antes de o importar.
Object.defineProperty(Platform, 'OS', { get: () => 'android', configurable: true });
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkBalanceByUssd, getSimCards, scheduleBackgroundSync, cancelBackgroundSync, readSnapshot, openBatterySettings, scheduleSmsNightly, cancelSmsNightly, markSmsScanned, readSmsNightlyStatus } = require('../native/device') as typeof import('../native/device');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { USSD } = require('../native/ussd') as typeof import('../native/ussd');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  USSD.vodacom.balance = '*100#';
});
afterAll(() => {
  USSD.vodacom.balance = null;
});

test('USSD direto: resposta da operadora é lida como saldo', async () => {
  mockNative.sendUssd.mockResolvedValueOnce('Saldo de dados: 2,70GB valido ate 10/12/2026 23:59');
  const r = await checkBalanceByUssd('vodacom', 3);
  expect(mockNative.sendUssd).toHaveBeenCalledWith('*100#', 3);
  expect(r).toMatchObject({ kind: 'parsed', balance: { gb: 2.7 } });
});

test('Android 7 (sem USSD direto): abre o marcador em vez de mostrar erro', async () => {
  mockNative.sendUssd.mockRejectedValueOnce(Object.assign(new Error('USSD direto requer Android 8 ou superior'), { code: 'ERR_USSD_UNSUPPORTED' }));
  expect(await checkBalanceByUssd('vodacom', null)).toEqual({ kind: 'dialer' });
  expect(Linking.openURL).toHaveBeenCalledWith('tel:' + encodeURIComponent('*111#'));
});

test('operadora não responde: erro com mensagem', async () => {
  mockNative.sendUssd.mockRejectedValueOnce(Object.assign(new Error('A operadora não respondeu (código -1)'), { code: 'ERR_USSD' }));
  expect(await checkBalanceByUssd('vodacom', null)).toEqual({ kind: 'error', message: 'A operadora não respondeu (código -1)' });
});

test('permissão de chamadas recusada: erro claro, sem pedido USSD', async () => {
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  expect(await checkBalanceByUssd('vodacom', null)).toEqual({ kind: 'error', message: 'Permissão de chamadas recusada' });
  expect(mockNative.sendUssd).not.toHaveBeenCalled();
});

test('SIM: operadora detetada; falha do módulo devolve lista vazia', async () => {
  mockNative.getSimCards.mockResolvedValueOnce([{ subscriptionId: 1, slot: 1, carrierName: 'Vodacom', displayName: null, mcc: '643', mnc: '04' }]);
  expect((await getSimCards())[0]).toMatchObject({ operator: 'vodacom', slot: 1 });
  mockNative.getSimCards.mockRejectedValueOnce(new Error('ERR_PERMISSION'));
  expect(await getSimCards()).toEqual([]);
});

test('2.º plano: agenda e cancela no módulo; falhas nunca rebentam', () => {
  scheduleBackgroundSync();
  cancelBackgroundSync();
  expect(mockNative.scheduleBackgroundSync).toHaveBeenCalledTimes(1);
  expect(mockNative.cancelBackgroundSync).toHaveBeenCalledTimes(1);
  mockNative.scheduleBackgroundSync.mockImplementationOnce(() => {
    throw new Error('ERR_NO_CONTEXT');
  });
  expect(() => scheduleBackgroundSync()).not.toThrow();
});

test('2.º plano: readSnapshot devolve o resumo ou null', () => {
  const snap = { updatedAt: 2, lastRunAt: 1, lastError: null, mobileBytesToday: 5, mobileBytesLast24h: 9, topApps: [] };
  mockNative.getSnapshot.mockReturnValueOnce(snap);
  expect(readSnapshot()).toEqual(snap);
  expect(readSnapshot()).toBeNull();
  mockNative.getSnapshot.mockImplementationOnce(() => {
    throw new Error('falhou');
  });
  expect(readSnapshot()).toBeNull();
});

test('2.º plano: definições de bateria devolvem o resultado do módulo (false se falhar)', () => {
  expect(openBatterySettings()).toBe(true);
  mockNative.openBatterySettings.mockReturnValueOnce(false);
  expect(openBatterySettings()).toBe(false);
  mockNative.openBatterySettings.mockImplementationOnce(() => {
    throw new Error('x');
  });
  expect(openBatterySettings()).toBe(false);
});

test('verificação diária de SMS: passa os remetentes ao módulo; falhas nunca rebentam', () => {
  scheduleSmsNightly(['vodacom', '155']);
  expect(mockNative.scheduleSmsNightly).toHaveBeenCalledWith(['vodacom', '155']);
  markSmsScanned(123);
  expect(mockNative.markSmsScanned).toHaveBeenCalledWith(123);
  cancelSmsNightly();
  expect(mockNative.cancelSmsNightly).toHaveBeenCalledTimes(1);
  const st = { lastRunAt: 5, lastCount: 2, notified: true, lastError: null };
  mockNative.getSmsNightlyStatus.mockReturnValueOnce(st);
  expect(readSmsNightlyStatus()).toEqual(st);
  expect(readSmsNightlyStatus()).toBeNull();
  mockNative.scheduleSmsNightly.mockImplementationOnce(() => {
    throw new Error('ERR_NO_CONTEXT');
  });
  expect(() => scheduleSmsNightly([])).not.toThrow();
});
