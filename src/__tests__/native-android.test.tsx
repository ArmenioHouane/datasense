/**
 * Caminhos Android do módulo nativo (o resto dos testes corre sem módulo nativo).
 * O módulo é simulado aqui; o comportamento Kotlin é testado à parte (ver README).
 */
import { Linking, PermissionsAndroid, Platform } from 'react-native';

const mockNative = {
  readSms: jest.fn(async (): Promise<unknown[]> => []),
  isIgnoringBatteryOptimizations: jest.fn(() => false),
  getOemInfo: jest.fn(() => ({ manufacturer: 'TECNO', family: 'transsion', autoStartKnown: true })),
  openAutoStartSettings: jest.fn(() => 'oem'),
  setLowBalanceWatch: jest.fn(),
  clearLowBalanceWatch: jest.fn(),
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
const { readInbox, isIgnoringBatteryOptimizations, getOemInfo, openAutoStartSettings, setLowBalanceWatch, getSimCards, scheduleBackgroundSync, cancelBackgroundSync, readSnapshot, openBatterySettings, scheduleSmsNightly, cancelSmsNightly, markSmsScanned, readSmsNightlyStatus } = require('../native/device') as typeof import('../native/device');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});

test('SMS: passa os remetentes ao nativo e descarta números de telemóvel normais (defesa em profundidade)', async () => {
  mockNative.readSms.mockResolvedValueOnce([
    { id: 1, sender: 'Vodacom', body: 'Pacote ativado: 2GB', date: 10 },
    { id: 2, sender: '+258841234567', body: 'tens 2GB para me passar?', date: 11 },
    { id: 3, sender: null, body: 'sem remetente 1GB', date: 12 },
    { id: 4, sender: '111', body: 'Saldo: 500MB', date: 13 },
  ]);
  const r = await readInbox(5, 100, ['vodacom', '111']);
  expect(mockNative.readSms).toHaveBeenCalledWith(5, 100, ['vodacom', '111']);
  expect(r.map((m) => m.id)).toEqual([1, 4]);
});

test('o saldo já não se consulta por USSD (sem checkBalanceByUssd nem sendUssd no módulo)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expect(require('../native/device')).not.toHaveProperty('checkBalanceByUssd');
  expect(mockNative).not.toHaveProperty('sendUssd');
});

test('2.º plano: bateria, arranque automático por fabricante e vigia de saldo baixo', () => {
  expect(isIgnoringBatteryOptimizations()).toBe(false);
  expect(getOemInfo()).toMatchObject({ family: 'transsion', autoStartKnown: true });
  expect(openAutoStartSettings()).toBe('oem');
  setLowBalanceWatch({ remainingGb: 1, totalGb: 2, thresholdPct: 15, at: 99, expiresAt: null });
  expect(mockNative.setLowBalanceWatch).toHaveBeenCalledWith(1_073_741_824, 2_147_483_648, 15, 99, null);
  mockNative.openAutoStartSettings.mockImplementationOnce(() => {
    throw new Error('x');
  });
  expect(openAutoStartSettings()).toBe('none');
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
