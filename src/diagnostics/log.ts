/** Ring buffer local de eventos (últimos 500, guardados no telemóvel) + captura de erros JS não tratados. Nada sai daqui sem opt-in (ver send.ts). */
export type DiagLevel = 'info' | 'warn' | 'error';
export type DiagEvent = { at: number; level: DiagLevel; area: string; message: string };

const MAX_EVENTS = 500;
const buffer: DiagEvent[] = [];
const listeners = new Set<(e: DiagEvent) => void>();

export function logEvent(level: DiagLevel, area: string, message: string): void {
  const e: DiagEvent = { at: Date.now(), level, area, message: String(message).slice(0, 500) };
  buffer.push(e);
  if (buffer.length > MAX_EVENTS) buffer.splice(0, buffer.length - MAX_EVENTS);
  for (const l of listeners) {
    try {
      l(e);
    } catch {
      /* um ouvinte nunca pode partir o registo */
    }
  }
}

/** Repõe eventos de sessões anteriores (do mais antigo para o mais recente), antes dos já registados. */
export function hydrateEvents(old: DiagEvent[]): void {
  const valid = old.filter((e) => e && typeof e.at === 'number' && typeof e.message === 'string');
  buffer.unshift(...valid);
  if (buffer.length > MAX_EVENTS) buffer.splice(0, buffer.length - MAX_EVENTS);
}

/** Do mais recente para o mais antigo. */
export function getEvents(): DiagEvent[] {
  return buffer.slice().reverse();
}

export function onEvent(l: (e: DiagEvent) => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function reportError(area: string, err: unknown): void {
  logEvent('error', area, err instanceof Error ? err.message : String(err));
}

let installed = false;
/** Instala o handler global de erros JS, encadeando o anterior. Idempotente. */
export function installGlobalErrorHandler(): void {
  if (installed) return;
  installed = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ErrorUtils } = require('react-native') as { ErrorUtils?: any };
    const eu = ErrorUtils ?? (globalThis as any).ErrorUtils;
    if (!eu?.setGlobalHandler) return;
    const previous = eu.getGlobalHandler?.();
    eu.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      reportError(isFatal ? 'crash' : 'js', error);
      if (typeof previous === 'function') previous(error, isFatal);
    });
  } catch {
    /* ambiente sem ErrorUtils (testes) */
  }
}

installGlobalErrorHandler();
