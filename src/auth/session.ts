import { ApiError, type TokenStore } from '../api/client.ts';
import type { Api } from '../api/endpoints.ts';
import type { OperatorId, Settings, User } from '../api/types.ts';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut'; reason?: 'expired' | 'logout' | 'deleted' }
  | { status: 'signedIn'; user: User; settings: Settings; offline: boolean };

/** Cache do último perfil (para abrir a app sem rede). */
export type ProfileCache = { load(): Promise<{ user: User; settings: Settings } | null>; save(v: { user: User; settings: Settings } | null): Promise<void> };

export function createSession(api: Api, tokens: TokenStore, cache: ProfileCache, onChange: (s: SessionState) => void) {
  let state: SessionState = { status: 'loading' };
  const set = (s: SessionState) => {
    state = s;
    onChange(s);
  };

  async function signedIn(user: User, settings: Settings, offline = false) {
    await cache.save({ user, settings });
    set({ status: 'signedIn', user, settings, offline });
  }

  return {
    get state() {
      return state;
    },
    /** Ao abrir a app: valida a sessão guardada; sem rede usa o perfil em cache. */
    async bootstrap() {
      if (!(await tokens.get())) return set({ status: 'signedOut' });
      try {
        const me = await api.me.get();
        await signedIn(me.user, me.settings);
      } catch (e) {
        if (e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout' || e.kind === 'server')) {
          const c = await cache.load();
          if (c) return set({ status: 'signedIn', ...c, offline: true });
        }
        await tokens.set(null);
        set({ status: 'signedOut', reason: 'expired' });
      }
    },
    async login(phone: string, password: string, device?: string) {
      const r = await api.auth.login({ phone, password, device });
      await tokens.set(r.tokens);
      const me = await api.me.get();
      await signedIn(me.user, me.settings);
    },
    async register(b: { name: string; phone: string; password: string; operator: OperatorId; email?: string; device?: string }) {
      const r = await api.auth.register(b);
      await tokens.set(r.tokens);
      const me = await api.me.get();
      await signedIn(me.user, me.settings);
    },
    /** Termina a sessão mesmo sem rede (o servidor revoga quando possível). */
    async logout(reason: 'logout' | 'expired' | 'deleted' = 'logout') {
      if (reason === 'logout') await api.auth.logout().catch(() => undefined);
      await tokens.set(null);
      await cache.save(null);
      set({ status: 'signedOut', reason });
    },
    async updateUser(user: User) {
      if (state.status === 'signedIn') await signedIn(user, state.settings, state.offline);
    },
    async updateSettings(settings: Settings) {
      if (state.status === 'signedIn') await signedIn(state.user, settings, state.offline);
    },
  };
}
