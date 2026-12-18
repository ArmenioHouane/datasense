import { useEffect, useState } from 'react';
import { Platform, Vibration } from 'react-native';
import { create } from 'zustand';
import { readJson, writeJson } from '@/rn/storage';

/** Definição local «Vibração» (só neste telemóvel; não vai para o servidor). */
const KEY = 'ds.haptics.v1';

type S = { enabled: boolean; loaded: boolean };
export const useHapticsStore = create<S>()(() => ({ enabled: true, loaded: false }));

let loading: Promise<void> | null = null;
/** Lê a definição guardada (uma só vez). Nunca lança. */
export function loadHaptics(): Promise<void> {
  if (!loading) {
    loading = readJson<boolean>(KEY)
      .then((v) => { if (!useHapticsStore.getState().loaded) useHapticsStore.setState({ enabled: v !== false, loaded: true }); })
      .catch(() => useHapticsStore.setState({ loaded: true }));
  }
  return loading;
}

export async function setHapticsEnabled(enabled: boolean): Promise<void> {
  useHapticsStore.setState({ enabled, loaded: true });
  try {
    await writeJson(KEY, enabled);
  } catch {
    /* a definição fica só em memória */
  }
}

/** Valor e setter para um switch nas Definições. */
export function useHapticsSetting(): [boolean, (v: boolean) => void] {
  const enabled = useHapticsStore((s) => s.enabled);
  useEffect(() => {
    void loadHaptics();
  }, []);
  return [enabled, (v) => void setHapticsEnabled(v)];
}

function buzz(pattern: number | number[]) {
  if (Platform.OS !== 'android' || !useHapticsStore.getState().enabled) return;
  void loadHaptics();
  try {
    Vibration.vibrate(pattern);
  } catch {
    /* sem vibrador ou sem permissão: ignora */
  }
}

/** Háptica curta, segura em qualquer plataforma (sem módulos nativos extra). */
export const haptics = {
  /** Toque/seleção. */
  tap: () => buzz(10),
  /** Ação concluída. */
  success: () => buzz([0, 14, 60, 18]),
  /** Aviso/erro. */
  warning: () => buzz([0, 30, 50, 30]),
};

/** Mantém o hook importável sem efeitos quando só se quer o estado. */
export function useHapticsReady(): boolean {
  const [ready, setReady] = useState(useHapticsStore.getState().loaded);
  useEffect(() => {
    void loadHaptics().then(() => setReady(true));
  }, []);
  return ready;
}
