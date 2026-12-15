import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { HAS_NATIVE, netSpeedRunning, requestNotifications, startNetSpeed, stopNetSpeed } from '../native/device';

/**
 * Notificação permanente com a velocidade da rede. O utilizador liga/desliga em Definições › Medição em segundo plano;
 * a escolha fica guardada e a app volta a ligar o serviço quando abre (o Android pára-o se o telemóvel reiniciar).
 */
type S = {
  enabled: boolean;
  /** Liga ou desliga. Devolve false se o Android não deixou ligar. */
  setEnabled: (on: boolean) => Promise<boolean>;
  /** Repõe o serviço conforme a escolha guardada (chamada ao abrir a app). */
  sync: () => void;
};

export const useNetSpeedStore = create<S>()(
  persist(
    (set, get) => ({
      enabled: false,
      setEnabled: async (on) => {
        if (!HAS_NATIVE) return false;
        if (!on) {
          stopNetSpeed();
          set({ enabled: false });
          return true;
        }
        await requestNotifications().catch(() => false); // sem isto o serviço corre, mas a notificação fica escondida
        const ok = startNetSpeed();
        set({ enabled: ok });
        return ok;
      },
      sync: () => {
        if (!HAS_NATIVE) return;
        if (get().enabled && !netSpeedRunning()) startNetSpeed();
        else if (!get().enabled && netSpeedRunning()) stopNetSpeed();
      },
    }),
    { name: 'ds.netspeed.v1', storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ enabled: s.enabled }) },
  ),
);
