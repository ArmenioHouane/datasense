import { create } from 'zustand';
import { useServerStore } from '@/rn/server';
import { ApiError } from '../api/client';
import type { OperatorId, Settings, SettingsPatch, User } from '../api/types';
import { createSession, type SessionState } from '../auth/session';
import { api, outbox, setSessionExpiredHandler } from '../rn/api';
import { clearLocalData, guestStore, profileCache, readJson, secureTokenStore, writeJson } from '../rn/storage';
import { uid } from '../sync/outbox';
import { useDataStore } from './data';
import { snackbar } from './snackbar';

/** Dono da fila de alterações guardada quando a sessão expira (só se reenvia à mesma conta). */
const QUEUE_OWNER_KEY = 'ds.outbox.owner.v1';

const applyPatch = (s: Settings, patch: SettingsPatch): Settings => ({ ...s, ...patch, alerts: { ...s.alerts, ...(patch.alerts ?? {}) } }) as Settings;

/** Alteração de definições feita sem rede e ainda por enviar (aplica-se por cima do que o servidor devolve). */
async function pendingSettingsPatch(): Promise<SettingsPatch | null> {
  const op = (await outbox.peek().catch(() => [])).find((o) => o.type === 'settings');
  return op && op.type === 'settings' ? op.patch : null;
}

const plural = (n: number) => (n === 1 ? '1 alteração' : `${n} alterações`);

type S = {
  status: SessionState['status'];
  reason?: 'expired' | 'logout' | 'deleted';
  user: User | null;
  settings: Settings | null;
  offline: boolean;
  bootstrap: () => Promise<void>;
  login: (phone: string, password: string) => Promise<void>;
  register: (b: { name: string; phone: string; password: string; operator: OperatorId; email?: string }) => Promise<void>;
  /** Entra sem registo: cria (ou reutiliza) uma conta local com credenciais geradas. */
  continueAsGuest: () => Promise<void>;
  logout: (reason?: 'logout' | 'expired' | 'deleted') => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (b: { name?: string; email?: string | null; operator?: OperatorId }) => Promise<User>;
  /** Offline-first: aplica e guarda localmente de imediato; sem rede (ou erro do servidor) fica na fila e segue depois. Só reverte se o servidor recusar o valor (erro 4xx de validação). */
  updateSettings: (patch: SettingsPatch) => Promise<boolean>;
};

const DEVICE = 'Android · DataSense';

const rnd = (n: number) => Math.floor(Math.random() * n);
const guestCreds = () => {
  const phone = `8${2 + rnd(6)}${String(rnd(1e7)).padStart(7, '0')}`;
  const chars = 'abcdefghijkmnopqrstuvwxyz23456789';
  const password = Array.from({ length: 20 }, () => chars[rnd(chars.length)]).join('') + 'a1';
  return { phone, password };
};

export const useSessionStore = create<S>()((set, get) => {
  const session = createSession(api, secureTokenStore, profileCache, (st) => {
    if (st.status === 'signedIn') set({ status: 'signedIn', user: st.user, settings: st.settings, offline: st.offline, reason: undefined });
    else if (st.status === 'signedOut') set({ status: 'signedOut', user: null, settings: null, offline: false, reason: st.reason });
    else set({ status: 'loading' });
  });
  // Sessão expirada: a fila de alterações por enviar NÃO é apagada (perdia-se trabalho em silêncio) — fica guardada
  // para a mesma conta e segue depois de iniciar sessão. Limpa-se o resto dos dados locais.
  const clearExceptQueue = () => Promise.all(['ds.usageCursor.v1', 'ds.records.v1'].map((k) => writeJson(k, null))).catch(() => undefined);
  setSessionExpiredHandler(() => {
    const ownerId = get().user?.id ?? null;
    void session.logout('expired');
    void (async () => {
      const n = await outbox.size().catch(() => 0);
      if (n > 0) {
        await writeJson(QUEUE_OWNER_KEY, ownerId);
        snackbar(`A sessão terminou. ${plural(n)} por enviar ${n === 1 ? 'fica guardada' : 'ficam guardadas'} e segue quando iniciares sessão.`);
      }
      await clearExceptQueue();
    })();
  });
  /** Depois de iniciar sessão: a fila guardada só segue se for da mesma conta; senão é descartada (com aviso). */
  const reconcileQueueOwner = async () => {
    const owner = await readJson<string>(QUEUE_OWNER_KEY);
    if (owner == null) return;
    await writeJson(QUEUE_OWNER_KEY, null);
    const me = get().user?.id;
    const n = await outbox.size();
    if (n > 0 && me && owner !== me) {
      await outbox.reset();
      snackbar(`${plural(n)} por enviar de outra conta ${n === 1 ? 'foi descartada' : 'foram descartadas'}.`);
    }
  };
  /** Servidor chegou com as definições: mantém por cima as alterações offline que ainda não foram enviadas. */
  const withPending = async (s: Settings): Promise<Settings> => {
    const p = await pendingSettingsPatch();
    return p ? applyPatch(s, p) : s;
  };
  /** Entra sem registo: reutiliza as credenciais guardadas ou cria uma conta local. */
  const enterAsGuest = async () => {
    const saved = await guestStore.get();
    if (saved) {
      try {
        return await session.login(saved.phone, saved.password, DEVICE);
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'INVALID_CREDENTIALS') throw e;
        await guestStore.set(null); // conta apagada: começa uma nova
      }
    }
    for (let i = 0; ; i++) {
      const c = guestCreds();
      try {
        await session.register({ name: 'Convidado', phone: c.phone, password: c.password, operator: 'vodacom', device: DEVICE });
        await guestStore.set(c);
        return;
      } catch (e) {
        if (i >= 4 || !(e instanceof ApiError) || e.code !== 'PHONE_TAKEN') throw e;
      }
    }
  };
  return {
    status: 'loading',
    user: null,
    settings: null,
    offline: false,
    bootstrap: async () => {
      // O servidor escolhido (builds de teste) tem de estar carregado antes do primeiro pedido.
      await useServerStore.getState().hydrate();
      await session.bootstrap();
      const cur = get().settings;
      if (cur) {
        const merged = await withPending(cur);
        if (merged !== cur) await session.updateSettings(merged);
      }
    },
    login: async (phone, password) => {
      await session.login(phone, password, DEVICE);
      await reconcileQueueOwner();
    },
    register: async (b) => {
      await session.register({ ...b, device: DEVICE });
      await reconcileQueueOwner();
    },
    continueAsGuest: async () => {
      await enterAsGuest();
      await reconcileQueueOwner();
    },
    logout: async (reason = 'logout') => {
      if (reason === 'deleted') await guestStore.set(null);
      await session.logout(reason);
      if (reason === 'expired') {
        // Nunca apaga em silêncio o que ainda não foi enviado.
        const n = await outbox.size().catch(() => 0);
        if (n > 0) {
          await writeJson(QUEUE_OWNER_KEY, get().user?.id ?? null);
          snackbar(`${plural(n)} por enviar ${n === 1 ? 'fica guardada' : 'ficam guardadas'} e segue quando iniciares sessão.`);
        }
        await clearExceptQueue();
        return;
      }
      await outbox.reset();
      await clearLocalData();
    },
    refreshProfile: async () => {
      try {
        const me = await api.me.get();
        await session.updateUser(me.user);
        await session.updateSettings(await withPending(me.settings));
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
      const ownerId = get().user?.id ?? null;
      // Aplica e guarda já (a app funciona sem rede); só um 4xx de validação do servidor desfaz.
      const apply = async (v: Settings) => {
        set({ settings: v });
        await session.updateSettings(v).catch(() => undefined); // grava no cache do perfil (sobrevive a reiniciar offline)
      };
      const optimistic = applyPatch(prev, patch);
      await apply(optimistic);
      const queue = async () => {
        await outbox.enqueue({ id: uid(), at: Date.now(), type: 'settings', patch });
        void useDataStore.getState().flush();
      };
      try {
        // Com uma alteração antiga ainda na fila, junta-se a ela (senão o envio atrasado sobrepunha o valor mais recente).
        if (await pendingSettingsPatch()) {
          await queue();
          return true;
        }
        const { settings } = await api.me.settings(patch);
        // Se entretanto houve outra alteração local, não a pisa com a resposta.
        if (get().settings === optimistic) await apply(settings);
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.kind === 'validation') {
          await apply(prev);
          snackbar(`Não foi possível guardar: ${e.message}`);
          return false;
        }
        // Sem rede, servidor em baixo, sessão a renovar…: fica guardado e segue depois.
        await queue().catch(() => undefined);
        // Sessão expirada a meio: a fila é desta conta (o handler de expiração pode já ter corrido antes de entrar este item).
        if (e instanceof ApiError && e.kind === 'auth') await writeJson(QUEUE_OWNER_KEY, ownerId).catch(() => undefined);
        if (e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout')) set({ offline: true });
        return true;
      }
    },
  };
});

export const unitPrefs = (s: Settings | null) => ({ unit: s?.unit ?? 'auto', decimals: s?.decimals ?? 2 }) as const;
