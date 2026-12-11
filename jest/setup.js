/* eslint-disable no-undef */
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-clipboard', () => {
  let v = '';
  return { setStringAsync: jest.fn(async (s) => ((v = s), true)), getStringAsync: jest.fn(async () => v) };
});
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: jest.fn(async () => undefined) }));
jest.mock('expo-secure-store', () => {
  const m = new Map();
  return { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1, getItemAsync: jest.fn(async (k) => m.get(k) ?? null), setItemAsync: jest.fn(async (k, v) => void m.set(k, v)), deleteItemAsync: jest.fn(async (k) => void m.delete(k)), __store: m };
});
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(), setNotificationChannelAsync: jest.fn(), setNotificationCategoryAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(async () => []), cancelScheduledNotificationAsync: jest.fn(), scheduleNotificationAsync: jest.fn(),
  dismissNotificationAsync: jest.fn(), getLastNotificationResponse: jest.fn(() => null), clearLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })), AndroidImportance: { HIGH: 6, DEFAULT: 5 }, SchedulableTriggerInputTypes: { DATE: 'date' },
}));

// Os testes usam o servidor real: as respostas chegam de forma assíncrona e são
// esperadas com waitFor/findBy. Desliga o aviso de act() pensado para testes síncronos.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;
