import { Linking, PermissionsAndroid, Platform } from 'react-native';
import DataSenseNative from '../../modules/datasense-native';
import type { OperatorId } from '../api/types';
import { detectOperators, type DetectedSim } from './operator';
import { parseUssdBalance, USSD, type UssdBalance } from './ussd';

/** true no Android com o módulo nativo compilado; false no web/testes (sem medição real). */
export const HAS_NATIVE = !!DataSenseNative;
const isAndroid = Platform.OS === 'android';

type Perm = (typeof PermissionsAndroid.PERMISSIONS)[keyof typeof PermissionsAndroid.PERMISSIONS];
async function request(p: Perm): Promise<boolean> {
  if (!isAndroid) return false;
  return (await PermissionsAndroid.request(p)) === PermissionsAndroid.RESULTS.GRANTED;
}
async function check(p: Perm): Promise<boolean> {
  return isAndroid ? PermissionsAndroid.check(p) : false;
}

export const hasUsageAccess = async () => (DataSenseNative ? DataSenseNative.hasUsageAccess() : false);
export const openUsageAccessSettings = async () => DataSenseNative?.openUsageAccessSettings();

export async function notificationsGranted(): Promise<boolean> {
  if (!isAndroid) return false;
  if (Number(Platform.Version) < 33) return true;
  return check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
}
export async function requestNotifications(): Promise<boolean> {
  if (!isAndroid) return false;
  if (Number(Platform.Version) < 33) return true;
  return request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
}
export const requestPhoneState = () => request(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE);
const requestCallPhone = () => request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);

export async function openExactAlarmSettings() {
  if (isAndroid) await Linking.sendIntent('android.settings.REQUEST_SCHEDULE_EXACT_ALARM').catch(() => Linking.openSettings());
}
export async function openBatteryOptimizationSettings() {
  if (isAndroid) await Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings());
}
/** Definições da app indicada (dados em 2.º plano). */
export async function openAppSettings(packageName: string): Promise<boolean> {
  if (DataSenseNative) return DataSenseNative.openAppSettings(packageName);
  await Linking.openSettings().catch(() => undefined);
  return false;
}

export async function dialUssd(code: string) {
  await Linking.openURL('tel:' + encodeURIComponent(code));
}

/** Cartões SIM com operadora detetada; [] sem módulo ou sem permissão. */
export async function getSimCards(): Promise<DetectedSim[]> {
  if (!DataSenseNative || !(await requestPhoneState())) return [];
  try {
    return detectOperators(await DataSenseNative.getSimCards());
  } catch {
    return [];
  }
}

export type UssdResult = { kind: 'parsed'; balance: UssdBalance; raw: string } | { kind: 'text'; raw: string } | { kind: 'dialer' } | { kind: 'error'; message: string };

/** Saldo por USSD direto quando há código de resposta única; senão abre o marcador. */
export async function checkBalanceByUssd(op: OperatorId, subscriptionId: number | null): Promise<UssdResult> {
  const codes = USSD[op];
  if (!DataSenseNative || !codes.balance) {
    await dialUssd(codes.menu).catch(() => undefined);
    return { kind: 'dialer' };
  }
  if (!(await requestCallPhone())) return { kind: 'error', message: 'Permissão de chamadas recusada' };
  try {
    const raw = await DataSenseNative.sendUssd(codes.balance, subscriptionId);
    const balance = parseUssdBalance(raw);
    return balance ? { kind: 'parsed', balance, raw } : { kind: 'text', raw };
  } catch (e) {
    // Android 7 não suporta USSD direto: abre o marcador e o utilizador cola a resposta.
    if ((e as { code?: string } | null)?.code === 'ERR_USSD_UNSUPPORTED') {
      await dialUssd(codes.menu).catch(() => undefined);
      return { kind: 'dialer' };
    }
    return { kind: 'error', message: e instanceof Error ? e.message : 'A operadora não respondeu' };
  }
}

/** Fonte de consumo para a sincronização (só Android). */
export const usageSource = DataSenseNative ? { hourlyByApp: (from: number, to: number) => DataSenseNative!.getHourlyByApp(from, to) } : null;

export function getInitialSharedText(): string | null {
  return DataSenseNative?.getInitialSharedText() ?? null;
}
export function addSharedTextListener(cb: (text: string) => void): () => void {
  if (!DataSenseNative) return () => undefined;
  const sub = DataSenseNative.addListener('onSharedText', (e) => cb(e.text));
  return () => sub.remove();
}

/* ---------------- SMS ---------------- */

export type InboxSms = { id: number; sender: string | null; body: string; date: number };

export const smsPermissionGranted = () => check(PermissionsAndroid.PERMISSIONS.READ_SMS);
export const requestSmsPermission = () => request(PermissionsAndroid.PERMISSIONS.READ_SMS);

/** SMS recebidas desde `since` (mais recentes primeiro). [] sem módulo nativo. Lança ERR_PERMISSION sem autorização. */
export async function readInbox(since: number, limit = 300): Promise<InboxSms[]> {
  if (!DataSenseNative) return [];
  const list = await DataSenseNative.readSms(since, limit);
  return list.filter((m) => typeof m.body === 'string' && m.body.length > 0).map((m) => ({ id: m.id, sender: m.sender, body: m.body!, date: m.date }));
}
