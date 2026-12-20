import { Platform } from 'react-native';
import { APP_VERSION } from '@/config/appInfo';
import { getApiUrl, isLocalUrl } from '@/rn/server';
import { useSessionStore } from '@/store/session';
import { getEvents, onEvent, type DiagEvent } from './log';

/** Payload anónimo: só área, mensagem truncada, hora, versão, plataforma e modelo. Sem telefone, nome ou ids. */
export function buildPayload(events: DiagEvent[]) {
  const model = (Platform.constants as { Model?: string } | undefined)?.Model;
  return {
    appVersion: APP_VERSION,
    platform: Platform.OS,
    ...(model ? { model: String(model).slice(0, 64) } : {}),
    events: events.slice(0, 20).map((e) => ({ area: e.area.slice(0, 40), message: e.message.slice(0, 300) || '-', at: e.at })),
  };
}

const MIN_GAP_MS = 60_000;
let lastSent = 0;
let started = false;

const diagnosticsUrl = () => (process.env.EXPO_PUBLIC_DIAGNOSTICS_URL ?? '').trim().replace(/\/+$/, '');

async function send(e: DiagEvent): Promise<void> {
  // Opt-in: sem o switch ligado nada sai do telemóvel.
  if (useSessionStore.getState().settings?.shareAnonymousStats !== true) return;
  const target = diagnosticsUrl() || getApiUrl();
  if (!target || isLocalUrl(target) || Date.now() - lastSent < MIN_GAP_MS) return;
  lastSent = Date.now();
  try {
    await globalThis.fetch(`${target}/v1/diagnostics`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(buildPayload([e])) });
  } catch {
    /* melhor esforço */
  }
}

/** Liga o envio de erros (nível error) ao ring buffer. Idempotente. */
export function startDiagnosticsReporting(): void {
  if (started) return;
  started = true;
  onEvent((e) => {
    if (e.level === 'error') void send(e);
  });
}

startDiagnosticsReporting();
export { getEvents };
