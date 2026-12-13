import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { snoozeTime, type PlannedAlert } from './alerts';

const SOURCE = 'datasense';
export const ACTION_PLAN = 'plan';
export const ACTION_SNOOZE = 'snooze';
/** Notificações locais só existem no Android (no web/testes são ignoradas). */
const supported = Platform.OS === 'android';

let ready: Promise<void> | null = null;

export function setupNotifications(): Promise<void> {
  if (!supported) return Promise.resolve();
  if (ready) return ready;
  ready = (async () => {
    Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
    await Notifications.setNotificationChannelAsync('expiry', { name: 'Expiração de pacotes', description: 'Avisos antes de os MB expirarem', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 200, 120, 200] });
    await Notifications.setNotificationChannelAsync('summary', { name: 'Resumos e recomendações', description: 'Resumo semanal e renovação inteligente', importance: Notifications.AndroidImportance.DEFAULT });
    await Notifications.setNotificationCategoryAsync('expiry', [
      { identifier: ACTION_PLAN, buttonTitle: 'Como aproveitar', options: { opensAppToForeground: true } },
      { identifier: ACTION_SNOOZE, buttonTitle: 'Lembrar às 22h', options: { opensAppToForeground: false } },
    ]);
  })();
  return ready;
}

/** Agenda exatamente o plano (cancela os alertas anteriores do DataSense, mantém os adiados). */
export async function syncAlerts(plan: PlannedAlert[]): Promise<void> {
  if (!supported) return;
  await setupNotifications();
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => {
        const d = (n.content.data ?? {}) as { source?: string; snooze?: boolean };
        return d.source === SOURCE && !d.snooze;
      })
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
  for (const a of plan) {
    await Notifications.scheduleNotificationAsync({
      identifier: `${SOURCE}-${a.id}`,
      content: { title: a.title, body: a.body, data: { source: SOURCE, id: a.id, url: a.url }, categoryIdentifier: a.category ?? undefined },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(a.at), channelId: a.channel },
    });
  }
}

export async function scheduleSnooze(title: string, body: string, url: string, now = Date.now()): Promise<void> {
  if (!supported) return;
  await Notifications.scheduleNotificationAsync({
    identifier: `${SOURCE}-snooze`,
    content: { title, body, data: { source: SOURCE, id: 'snooze', url, snooze: true }, categoryIdentifier: 'expiry' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(snoozeTime(now)), channelId: 'expiry' },
  });
}

/** Mostra já uma notificação (Definições › Alertas › teste). Devolve false se não suportado. */
export async function showNow(title: string, body: string, url: string, id = 'test'): Promise<boolean> {
  if (!supported) return false;
  await setupNotifications();
  await Notifications.scheduleNotificationAsync({ content: { title, body, data: { source: SOURCE, id, url, snooze: true }, categoryIdentifier: 'expiry' }, trigger: null });
  return true;
}

/** Respostas a notificações: abre o deep link; “Lembrar às 22h” reagenda sem abrir a app. */
export function addNotificationOpenListener(onOpen: (url: string) => void): () => void {
  if (!supported) return () => undefined;
  const handle = (r: Notifications.NotificationResponse) => {
    const c = r.notification.request.content;
    const data = (c.data ?? {}) as { source?: string; url?: string };
    if (data.source !== SOURCE) return;
    if (r.actionIdentifier === ACTION_SNOOZE) {
      void scheduleSnooze(c.title ?? 'DataSense', c.body ?? '', data.url ?? 'datasense://home');
      void Notifications.dismissNotificationAsync(r.notification.request.identifier);
      return;
    }
    if (data.url) onOpen(data.url);
  };
  const last = Notifications.getLastNotificationResponse();
  if (last) {
    handle(last);
    Notifications.clearLastNotificationResponse();
  }
  const sub = Notifications.addNotificationResponseReceivedListener(handle);
  return () => sub.remove();
}
