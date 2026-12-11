import { create } from 'zustand';
import { useServerStore } from '@/rn/server';
import { ApiError } from '../api/client';
import type { OperatorId, Settings, User } from '../api/types';
import { createSession, type SessionState } from '../auth/session';
import { api, outbox, setSessionExpiredHandler } from '../rn/api';
import { clearLocalData, profileCache, secureTokenStore } from '../rn/storage';
import { snackbar } from './snackbar';

type SettingsPatch = Partial<Omit<Settings, 'alerts'>> & { alerts?: Partial<Settings['alerts']> };

type S = {
  status: SessionState['status'];
  reason?: 'expired' | 'logout' | 'deleted';
  user: User | null;
  settings: Settings | null;
  offline: boolean;
  bootstrap: () => Promise<void>;
  login: (phone: string, password: string) => Promise<void>;
  register: (b: { name: string; phone: string; password: string; operator: OperatorId; email?: string }) => Promise<void>;
  logout: (reason?: 'logout' | 'expired' | 'deleted') => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (b: { name?: string; email?: string | null; operator?: OperatorId }) => Promise<User>;
  /** Atualização otimista; reverte e avisa se o servidor recusar ou não houver rede. */
  updateSettings: (patch: SettingsPatch) => Promise<boolean>;
};

const DEVICE = 'Android · DataSense';

export const useSessionStore = create<S>()((set, get) => {
  const session = createSession(api, secureTokenStore, profileCache, (st) => {
    if (st.status === 'signedIn') set({ status: 'signedIn', user: st.user, settings: st.settings, offline: st.offline, reason: undefined });
    else if (st.status === 'signedOut') set({ status: 'signedOut', user: null, settings: null, offline: false, reason: st.reason });
    else set({ status: 'loading' });
  });
  setSessionExpiredHandler(() => {
    void outbox.reset();
    void clearLocalData();
    void session.logout('expired');
  });
  return {
    status: 'loading',
    user: null,
    settings: null,
    offline: false,
    bootstrap: async () => {
      // O servidor escolhido (builds de teste) tem de estar carregado antes do primeiro pedido.
      await useServerStore.getState().hydrate();
      await session.bootstrap();
    },
    login: (phone, password) => session.login(phone, password, DEVICE),
    register: (b) => session.register({ ...b, device: DEVICE }),
    logout: async (reason = 'logout') => {
      await session.logout(reason);
      await outbox.reset();
      await clearLocalData();
    },
    refreshProfile: async () => {
      try {
        const me = await api.me.get();
        await session.updateUser(me.user);
        await session.updateSettings(me.settings);
        set({ offline: false });
      } catch (e) {
        if (e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout')) set({ offline: true });
      }
    },
    updateProfile: async (b) => {
      const { user } = await api.me.update(b);
      await session.updateUser(user);
      return user;
    },
    updateSettings: async (patch) => {
      const prev = get().settings;
      if (!prev) return false;
      const optimistic: Settings = { ...prev, ...patch, alerts: { ...prev.alerts, ...(patch.alerts ?? {}) } } as Settings;
      set({ settings: optimistic });
      try {
        const { settings } = await api.me.settings(patch);
        await session.updateSettings(settings);
        return true;
      } catch (e) {
        set({ settings: prev });
        snackbar(e instanceof ApiError ? `Não foi possível guardar: ${e.message}` : 'Não foi possível guardar');
        return false;
      }
    },
  };
});

export const unitPrefs = (s: Settings | null) => ({ unit: s?.unit ?? 'auto', decimals: s?.decimals ?? 2 }) as const;
