import AsyncStorage from '@react-native-async-storage/async-storage';
import { getEvents, hydrateEvents, onEvent, type DiagEvent } from './log';

const KEY = 'ds.diag.events.v1';
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Guarda o registo no telemóvel para sobreviver a reinícios (e a crashes). Fica só no aparelho. Idempotente. */
export function startDiagnosticsPersistence(): void {
  if (started) return;
  started = true;
  void AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (raw) hydrateEvents(JSON.parse(raw) as DiagEvent[]);
    })
    .catch(() => undefined);
  onEvent(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      void AsyncStorage.setItem(KEY, JSON.stringify(getEvents().reverse())).catch(() => undefined);
    }, 1500);
  });
}

export const clearPersistedEvents = () => AsyncStorage.removeItem(KEY).catch(() => undefined);
