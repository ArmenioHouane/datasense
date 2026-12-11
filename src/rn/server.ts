import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

/**
 * Servidor da API.
 * - Por omissão: EXPO_PUBLIC_API_URL (definido no build).
 * - Builds de teste (EXPO_PUBLIC_SERVER_SWITCH=1, ou em desenvolvimento) permitem mudar o servidor
 *   no ecrã de entrada — útil para apontar o telemóvel para o PC sem voltar a compilar.
 */
/** Endereço especial: a API corre dentro da app (SQLite no telemóvel), sem rede nem servidor. */
export const LOCAL_PREFIX = 'local://';
export const LOCAL_URL = 'local://device';
/** Build “local primeiro”: por omissão a app usa a API embutida (EXPO_PUBLIC_LOCAL_MODE=1). */
export const LOCAL_MODE = process.env.EXPO_PUBLIC_LOCAL_MODE === '1';
export const isLocalUrl = (u: string) => u.startsWith(LOCAL_PREFIX);
export const DEFAULT_API_URL = LOCAL_MODE ? LOCAL_URL : (process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:8080').replace(/\/+$/, '');
export const SERVER_SWITCH = process.env.EXPO_PUBLIC_SERVER_SWITCH === '1' || (typeof __DEV__ !== 'undefined' && __DEV__);

const KEY = 'ds.server.v1';
let current = DEFAULT_API_URL;

/** URL atual (síncrono — usado em cada pedido). */
export const getApiUrl = () => current;

/** Normaliza e valida um endereço escrito pelo utilizador; devolve null se inválido. */
export function normalizeServerUrl(raw: string): string | null {
  let s = raw.trim().replace(/\/+$/, '');
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  const m = s.match(/^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?(\/[^\s?#]*)?$/i);
  if (!m) return null;
  if (m[3] && (+m[3] < 1 || +m[3] > 65535)) return null;
  return `${m[1]!.toLowerCase()}://${m[2]!.toLowerCase()}${m[3] ? ':' + m[3] : ''}${m[4] ?? ''}`;
}

export type ServerCheck = { ok: true; ms: number } | { ok: false; message: string };

/** Testa se o endereço responde como uma API DataSense (GET /health). */
export async function checkServer(url: string, timeoutMs = 6000, fetchImpl: typeof fetch = (i, init) => globalThis.fetch(i, init)): Promise<ServerCheck> {
  if (isLocalUrl(url)) return { ok: true, ms: 0 };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = Date.now();
  try {
    const r = await fetchImpl(url + '/health', { signal: ctrl.signal });
    const body = (await r.json().catch(() => null)) as { ok?: boolean } | null;
    if (!r.ok || body?.ok !== true) return { ok: false, message: 'O endereço responde, mas não é uma API DataSense.' };
    return { ok: true, ms: Date.now() - start };
  } catch {
    return {
      ok: false,
      message: ctrl.signal.aborted
        ? 'Sem resposta. Confirma o IP, a porta e que o telemóvel está na mesma rede Wi-Fi.'
        : 'Não foi possível ligar. Confirma o endereço e que o servidor está a correr.',
    };
  } finally {
    clearTimeout(t);
  }
}

type S = { url: string; custom: boolean; hydrated: boolean; hydrate: () => Promise<void>; set: (url: string | null) => Promise<void> };

export const useServerStore = create<S>()((set) => ({
  url: DEFAULT_API_URL,
  custom: false,
  hydrated: false,
  hydrate: async () => {
    if (SERVER_SWITCH) {
      const saved = await AsyncStorage.getItem(KEY).catch(() => null);
      const n = saved ? normalizeServerUrl(saved) : null;
      if (n) current = n;
    }
    set({ url: current, custom: current !== DEFAULT_API_URL, hydrated: true });
  },
  /** null repõe o servidor do build. Mudar de servidor obriga a nova sessão (as contas são por servidor). */
  set: async (url) => {
    current = url ?? DEFAULT_API_URL;
    if (url) await AsyncStorage.setItem(KEY, url);
    else await AsyncStorage.removeItem(KEY);
    set({ url: current, custom: current !== DEFAULT_API_URL });
  },
}));
