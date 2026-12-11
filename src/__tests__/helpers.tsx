import React from 'react';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import App from '../../App';
import { resetTokenMemory } from '@/rn/storage';
import { outbox } from '@/rn/api';
import { useSessionStore } from '@/store/session';
import { useDataStore } from '@/store/data';
import { useDeviceStore } from '@/store/device';
import { useSnackbar } from '@/store/snackbar';
import { useRegisterDraft } from '@/store/register';

// Servidor real: respostas assíncronas esperadas com waitFor/findBy (a biblioteca repõe a flag ao importar).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

export const API = process.env.EXPO_PUBLIC_API_URL!;
const H = 3_600_000;
const D = 24 * H;
export { H, D };

/** Chamada direta à API (preparar dados e confirmar o que ficou gravado). */
export async function call(method: string, path: string, token?: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

let n = 0;
export function uniquePhone() {
  n++;
  return `84${String(Date.now() % 10_000_000).padStart(7, '0')}`.slice(0, 2) + String((Date.now() + n * 7919) % 10_000_000).padStart(7, '0');
}

export type Account = { phone: string; password: string; token: string; refresh: string; userId: string };

export async function createAccount(name = 'Armenio Houane', operator = 'vodacom'): Promise<Account> {
  const phone = uniquePhone();
  const password = 'segura123';
  const r = await call('POST', '/v1/auth/register', undefined, { name, phone, password, operator });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { phone, password, token: r.body.tokens.accessToken, refresh: r.body.tokens.refreshToken, userId: r.body.user.id };
}

/** Histórico realista: 3 semanas expiradas com saldo lido + 1 ativo (expira dentro de ~3 h) + consumo por app. */
export async function seedHistory(a: Account, opts: { usage?: boolean } = {}) {
  const now = Date.now();
  for (const k of [3, 2, 1]) {
    const r = await call('POST', '/v1/records', a.token, { packageId: 'v-semanal200', activatedAt: now - k * 7 * D - 3 * H, mode: 'new' });
    await call('POST', `/v1/records/${r.body.record.id}/readings`, a.token, { remainingGb: 2.6, source: 'ussd' });
  }
  const act = await call('POST', '/v1/records', a.token, { packageId: 'v-semanal200', activatedAt: now - 7 * D + 3 * H, mode: 'new' });
  await call('POST', `/v1/records/${act.body.record.id}/readings`, a.token, { remainingGb: 2.7, source: 'sms' });
  if (opts.usage) {
    const h0 = Math.floor(now / H) * H;
    const buckets = [];
    for (let h = 1; h <= 72; h++) {
      buckets.push({ hour: h0 - h * H, packageName: 'com.zhiliaoapp.musically', label: 'TikTok', fgBytes: 25 * 1024 * 1024, bgBytes: 3 * 1024 * 1024 });
      buckets.push({ hour: h0 - h * H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 6 * 1024 * 1024, bgBytes: 2 * 1024 * 1024 });
    }
    await call('POST', '/v1/usage', a.token, { buckets });
  }
  return act.body.record.id as string;
}

/** Simula o telemóvel “a frio”: sem dados locais nem estado em memória. */
export async function resetDevice() {
  await AsyncStorage.clear();
  (SecureStore as unknown as { __store: Map<string, string> }).__store.clear();
  resetTokenMemory();
  await outbox.reset();
  useSessionStore.setState({ status: 'loading', user: null, settings: null, offline: false, reason: undefined });
  useDataStore.getState().reset();
  useDeviceStore.setState({ onboardedUsers: [], welcomePage: 0, exactAlarmOpened: false, batteryOpened: false, simulated: { usage: false, notifications: false } });
  useSnackbar.setState({ current: null });
  useRegisterDraft.setState({ packageId: null, editingId: null, source: 'catalog' });
}

/** Entra com a conta sem passar pela interface (tokens no armazenamento seguro) e salta o onboarding. */
export async function signInAs(a: Account, onboarded = true) {
  await SecureStore.setItemAsync('ds.tokens.v1', JSON.stringify({ accessToken: a.token, accessExpiresAt: Date.now() + 14 * 60_000, refreshToken: a.refresh, refreshExpiresAt: Date.now() + 30 * D, sessionId: 'x' }));
  resetTokenMemory();
  if (onboarded) useDeviceStore.setState({ onboardedUsers: [a.userId] });
}

export function renderApp() {
  return render(<App />);
}

export async function waitForText(t: string | RegExp, timeout = 8000) {
  return waitFor(() => expect(screen.getAllByText(t).length).toBeGreaterThan(0), { timeout });
}

export const settle = (ms = 300) => act(() => new Promise((r) => setTimeout(r, ms)));

/** Desmonta e deixa terminar pedidos em curso (evita trabalho depois do fim do teste). */
export async function drain() {
  cleanup();
  await new Promise((r) => setTimeout(r, 1200));
}
