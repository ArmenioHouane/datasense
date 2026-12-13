import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Estado deste dispositivo (não da conta): onboarding concluído por utilizador e
 * autorizações que o Android não permite consultar (alarmes exatos, bateria) — marcadas quando o utilizador as abre.
 */
type S = {
  onboardedUsers: string[];
  welcomePage: number;
  exactAlarmOpened: boolean;
  batteryOpened: boolean;
  /** Quando a app foi aberta pela primeira vez neste telemóvel (ms). */
  installedAt: number;
  simulated: { usage: boolean; notifications: boolean };
  markOnboarded: (userId: string) => void;
  setWelcomePage: (n: number) => void;
  set: (p: Partial<Omit<S, 'markOnboarded' | 'setWelcomePage' | 'set'>>) => void;
};

export const useDeviceStore = create<S>()(
  persist(
    (set) => ({
      onboardedUsers: [],
      welcomePage: 0,
      exactAlarmOpened: false,
      batteryOpened: false,
      installedAt: Date.now(),
      simulated: { usage: false, notifications: false },
      markOnboarded: (id) => set((s) => ({ onboardedUsers: s.onboardedUsers.includes(id) ? s.onboardedUsers : [...s.onboardedUsers, id] })),
      setWelcomePage: (n) => set({ welcomePage: n }),
      set: (p) => set(p),
    }),
    { name: 'ds.device.v1', storage: createJSONStorage(() => AsyncStorage), partialize: (s) => ({ onboardedUsers: s.onboardedUsers, exactAlarmOpened: s.exactAlarmOpened, batteryOpened: s.batteryOpened, installedAt: s.installedAt, simulated: s.simulated }) },
  ),
);
