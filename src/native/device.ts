import { Linking, PermissionsAndroid, Platform } from 'react-native';
import DataSenseNative from '../../modules/datasense-native';
import type { OperatorId } from '../api/types';
import type { NativeSnapshot, NativeSmsNightlyStatus } from '../../modules/datasense-native/src/DataSenseNative.types';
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
/** Operadora (READ_PHONE_STATE) e número do SIM (READ_PHONE_NUMBERS); o estado do telefone chega para a operadora. */
async function requestSimAccess(): Promise<boolean> {
  if (!(await requestPhoneState())) return false;
  // O número do SIM é opcional: se for recusado, a operadora continua a ser detetada.
  await request(PermissionsAndroid.PERMISSIONS.READ_PHONE_NUMBERS).catch(() => false);
  return true;
}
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
  if (!DataSenseNative || !(await requestSimAccess())) return [];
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

/* ---------------- USSD dentro da app (serviço de acessibilidade) ---------------- */

export type UssdScreen = { text: string; hasInput: boolean; buttons: string[] };

/** true se o serviço de acessibilidade do DataSense está ligado (USSD sem sair da app). */
export function ussdServiceEnabled(): boolean {
  try {
    return !!DataSenseNative?.isUssdServiceEnabled();
  } catch {
    return false;
  }
}
export const openAccessibilitySettings = () => DataSenseNative?.openAccessibilitySettings();

/** Marca o código (sem abrir o marcador) e devolve o texto da resposta da operadora. */
export async function ussdSessionStart(code: string, subscriptionId: number | null = null): Promise<UssdScreen> {
  if (!DataSenseNative) throw new Error('USSD na app só existe no Android');
  if (!(await requestCallPhone())) throw new Error('Permissão de chamadas recusada');
  return DataSenseNative.ussdSessionStart(code, subscriptionId);
}
export async function ussdSessionReply(text: string): Promise<UssdScreen> {
  if (!DataSenseNative) throw new Error('USSD na app só existe no Android');
  return DataSenseNative.ussdSessionReply(text);
}
export function ussdSessionEnd(): void {
  try {
    DataSenseNative?.ussdSessionEnd();
  } catch {
    /* já terminada */
  }
}

/** Fonte de consumo para a sincronização (só Android). */
export const usageSource = DataSenseNative ? { hourlyByApp: (from: number, to: number) => DataSenseNative!.getHourlyByApp(from, to) } : null;

/** Totais do aparelho (dados móveis e Wi‑Fi) exatamente como o Android os conta; null sem módulo/permissão. */
export async function getDeviceTotals(from: number, to: number): Promise<{ mobileBytes: number; wifiBytes: number } | null> {
  if (!DataSenseNative) return null;
  try {
    return await DataSenseNative.getDeviceTotals(from, to);
  } catch {
    return null;
  }
}

/* ---------------- Notificação com a velocidade da rede (serviço em primeiro plano) ---------------- */

/** Liga a notificação de velocidade; false se o Android não deixar ou sem módulo nativo. */
export function startNetSpeed(): boolean {
  try {
    return !!DataSenseNative?.startNetSpeed();
  } catch {
    return false;
  }
}
export function stopNetSpeed(): void {
  try {
    DataSenseNative?.stopNetSpeed();
  } catch {
    /* já parada */
  }
}
export function netSpeedRunning(): boolean {
  try {
    return !!DataSenseNative?.isNetSpeedRunning();
  } catch {
    return false;
  }
}

/* ---------------- Medição em segundo plano (WorkManager) ---------------- */

/** Agenda a medição periódica (idempotente). Não faz nada sem módulo. */
export function scheduleBackgroundSync(): void {
  try {
    DataSenseNative?.scheduleBackgroundSync();
  } catch {
    /* sem módulo ou sem acesso: tenta de novo na próxima abertura */
  }
}
export function cancelBackgroundSync(): void {
  try {
    DataSenseNative?.cancelBackgroundSync();
  } catch {
    /* já cancelada */
  }
}
/** Último resumo guardado pelo trabalho em segundo plano; null sem módulo, sem execuções ou em caso de erro. */
export function readSnapshot(): NativeSnapshot | null {
  try {
    return DataSenseNative?.getSnapshot() ?? null;
  } catch {
    return null;
  }
}
/* ---------------- Verificação diária de SMS (≈ 22:00, sem abrir a app) ---------------- */

/** Liga a verificação diária. `senders` = remetentes conhecidos das operadoras (do catálogo). Idempotente. */
export function scheduleSmsNightly(senders: string[]): void {
  try {
    DataSenseNative?.scheduleSmsNightly(senders);
  } catch {
    /* sem módulo: tenta de novo na próxima abertura */
  }
}
export function cancelSmsNightly(): void {
  try {
    DataSenseNative?.cancelSmsNightly();
  } catch {
    /* já cancelada */
  }
}
/** Diz ao trabalho noturno que as SMS até `at` já foram lidas pela app. */
export function markSmsScanned(at: number): void {
  try {
    DataSenseNative?.markSmsScanned(at);
  } catch {
    /* melhor esforço */
  }
}
export function readSmsNightlyStatus(): NativeSmsNightlyStatus | null {
  try {
    return DataSenseNative?.getSmsNightlyStatus() ?? null;
  } catch {
    return null;
  }
}

/** Abre as definições de bateria/arranque automático; false sem módulo ou se não abrir. */
export function openBatterySettings(): boolean {
  try {
    return !!DataSenseNative?.openBatterySettings();
  } catch {
    return false;
  }
}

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
