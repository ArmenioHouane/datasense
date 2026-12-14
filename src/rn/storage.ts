import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { TokenStore } from '../api/client';
import type { Catalog, Settings, Tokens, User } from '../api/types';
import type { OutboxOp, OutboxStorage } from '../sync/outbox';
import type { Cursor } from '../sync/usageSync';
import type { ProfileCache } from '../auth/session';

/** Tokens no Android Keystore (expo-secure-store); no web, AsyncStorage (só pré-visualização). */
const TOKENS_KEY = 'ds.tokens.v1';
let mem: Tokens | null | undefined;
const secure = Platform.OS !== 'web';

export const secureTokenStore: TokenStore = {
  async get() {
    if (mem !== undefined) return mem;
    try {
      const raw = secure ? await SecureStore.getItemAsync(TOKENS_KEY) : await AsyncStorage.getItem(TOKENS_KEY);
      mem = raw ? (JSON.parse(raw) as Tokens) : null;
    } catch {
      mem = null;
    }
    return mem;
  },
  async set(t) {
    mem = t;
    if (secure) {
      if (t) await SecureStore.setItemAsync(TOKENS_KEY, JSON.stringify(t), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      else await SecureStore.deleteItemAsync(TOKENS_KEY);
    } else if (t) await AsyncStorage.setItem(TOKENS_KEY, JSON.stringify(t));
    else await AsyncStorage.removeItem(TOKENS_KEY);
  },
};

/** Credenciais geradas do modo convidado (só neste telemóvel, no Keystore). */
const GUEST_KEY = 'ds.guest.v1';
export type GuestCreds = { phone: string; password: string };
export const guestStore = {
  async get(): Promise<GuestCreds | null> {
    try {
      const raw = secure ? await SecureStore.getItemAsync(GUEST_KEY) : await AsyncStorage.getItem(GUEST_KEY);
      return raw ? (JSON.parse(raw) as GuestCreds) : null;
    } catch {
      return null;
    }
  },
  async set(c: GuestCreds | null) {
    if (secure) {
      if (c) await SecureStore.setItemAsync(GUEST_KEY, JSON.stringify(c), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      else await SecureStore.deleteItemAsync(GUEST_KEY);
    } else if (c) await AsyncStorage.setItem(GUEST_KEY, JSON.stringify(c));
    else await AsyncStorage.removeItem(GUEST_KEY);
  },
};

/** Testes: esquece o valor em memória (simula reiniciar a app). */
export function resetTokenMemory() {
  mem = undefined;
}

export async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    await AsyncStorage.removeItem(key).catch(() => undefined);
    return null;
  }
}
export const writeJson = (key: string, v: unknown) => (v == null ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, JSON.stringify(v)));

export const outboxStorage: OutboxStorage = { load: async () => (await readJson<OutboxOp[]>('ds.outbox.v1')) ?? [], save: (ops) => writeJson('ds.outbox.v1', ops.length ? ops : null) };
export const usageCursor: Cursor = { load: () => readJson<number>('ds.usageCursor.v1'), save: (h) => writeJson('ds.usageCursor.v1', h) };
export const profileCache: ProfileCache = { load: () => readJson<{ user: User; settings: Settings }>('ds.profile.v1'), save: (v) => writeJson('ds.profile.v1', v) };
export const catalogCache = { load: () => readJson<{ etag: string; catalog: Catalog }>('ds.catalog.v1'), save: (v: { etag: string; catalog: Catalog }) => writeJson('ds.catalog.v1', v) };

/** Dados locais da conta (o catálogo é público e fica). */
export async function clearLocalData() {
  await AsyncStorage.multiRemove(['ds.outbox.v1', 'ds.usageCursor.v1', 'ds.profile.v1', 'ds.records.v1']);
}
