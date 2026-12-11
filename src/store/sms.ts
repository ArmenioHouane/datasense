import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError } from '../api/client';
import { HAS_NATIVE, readInbox, requestSmsPermission, smsPermissionGranted } from '../native/device';
import { buildDetections, type Detection } from '../sms/detect';
import { useCatalogStore, pkgMap } from './catalog';
import { useDataStore } from './data';
import { useSessionStore } from './session';
import { snackbar } from './snackbar';

/**
 * Leitura automática das SMS das operadoras (Android, com autorização READ_SMS).
 * As SMS são lidas e interpretadas só no telemóvel; ao confirmar, apenas o pacote e a hora
 * (ou o saldo) são enviados ao servidor.
 */
type S = {
  /** O utilizador ativou a leitura de SMS neste telemóvel. */
  enabled: boolean;
  /** O convite para ativar foi fechado. */
  promptDismissed: boolean;
  dismissPrompt: () => void;
  /** SMS já tratadas (registadas, aplicadas ou ignoradas). */
  handled: string[];
  lastScanAt: number | null;
  permission: 'unknown' | 'granted' | 'denied';
  scanning: boolean;
  detections: Detection[];
  /** Erro da última leitura (para mostrar ao utilizador). */
  error: string | null;
  enable: () => Promise<boolean>;
  disable: () => void;
  refreshPermission: () => Promise<boolean>;
  scan: () => Promise<number>;
  /** Regista o pacote (activation) ou aplica o saldo (balance). `packageId` para escolher entre candidatos. */
  accept: (d: Detection, packageId?: string) => Promise<boolean>;
  dismiss: (d: Detection) => void;
};

const MAX_HANDLED = 500;

export const useSmsStore = create<S>()(
  persist(
    (set, get) => {
      const markHandled = (key: string) => set((s) => ({ handled: [key, ...s.handled.filter((k) => k !== key)].slice(0, MAX_HANDLED), detections: s.detections.filter((d) => d.key !== key) }));
      return {
        enabled: false,
        promptDismissed: false,
        dismissPrompt: () => set({ promptDismissed: true }),
        handled: [],
        lastScanAt: null,
        permission: 'unknown',
        scanning: false,
        detections: [],
        error: null,

        refreshPermission: async () => {
          if (!HAS_NATIVE) return false;
          const ok = await smsPermissionGranted().catch(() => false);
          set({ permission: ok ? 'granted' : 'denied' });
          return ok;
        },

        enable: async () => {
          if (!HAS_NATIVE) {
            snackbar('A leitura de SMS só existe na app Android');
            return false;
          }
          const ok = (await smsPermissionGranted().catch(() => false)) || (await requestSmsPermission().catch(() => false));
          set({ permission: ok ? 'granted' : 'denied', enabled: ok });
          if (!ok) {
            snackbar('Sem autorização para ler SMS. Podes colar a SMS manualmente.');
            return false;
          }
          const n = await get().scan();
          snackbar(n ? `Encontrámos ${n} SMS de pacotes por confirmar` : 'Leitura de SMS ativada');
          return true;
        },

        disable: () => set({ enabled: false, detections: [] }),

        scan: async () => {
          const st = get();
          const catalog = useCatalogStore.getState().catalog;
          const user = useSessionStore.getState().user;
          if (!HAS_NATIVE || !st.enabled || st.scanning || !catalog || !user) return 0;
          set({ scanning: true, error: null });
          try {
            // Sem os registos do servidor não dá para saber o que já está registado: carrega primeiro.
            for (let i = 0; i < 50 && useDataStore.getState().loading; i++) await new Promise((r) => setTimeout(r, 200));
            if (!useDataStore.getState().loaded) await useDataStore.getState().refresh();
            if (!useDataStore.getState().loaded) return 0;
            const now = Date.now();
            const inbox = await readInbox(now - 30 * 86_400_000, 400);
            const detections = buildDetections(inbox, catalog, useDataStore.getState().records, { handled: new Set(get().handled), operator: user.operator, now });
            set({ detections, lastScanAt: now, permission: 'granted' });
            return detections.length;
          } catch (e) {
            const code = (e as { code?: string } | null)?.code;
            if (code === 'ERR_PERMISSION') set({ permission: 'denied', enabled: false, detections: [], error: 'A autorização para ler SMS foi retirada.' });
            else set({ error: 'Não foi possível ler as SMS.' });
            return 0;
          } finally {
            set({ scanning: false });
          }
        },

        accept: async (d, chosen) => {
          const data = useDataStore.getState();
          try {
            if (d.kind === 'activation') {
              const packageId = chosen ?? d.packageId;
              if (!packageId) return false;
              const catalog = useCatalogStore.getState().catalog;
              const p = catalog ? pkgMap(catalog).get(packageId) : null;
              // Chave de idempotência = a própria SMS: confirmar duas vezes (ou noutro telemóvel) não duplica.
              const r = await data.register({ packageId, activatedAt: Math.min(d.activatedAt, Date.now()), mode: 'accumulate', source: 'sms' }, d.key);
              markHandled(d.key);
              snackbar(r.queued ? 'Sem ligação: será enviado quando a rede voltar' : `${p?.name ?? 'Pacote'} registado a partir da SMS`, {
                label: 'Desfazer',
                onPress: () => {
                  set((s) => ({ handled: s.handled.filter((k) => k !== d.key) }));
                  void useDataStore.getState().remove(r.id).then(() => get().scan());
                },
              });
            } else {
              if (!d.recordId || d.remainingGb == null) return false;
              const r = await data.addReading(d.recordId, d.remainingGb, 'sms');
              markHandled(d.key);
              snackbar(r.queued ? 'Sem ligação: saldo será enviado quando a rede voltar' : 'Saldo atualizado a partir da SMS');
            }
            return true;
          } catch (e) {
            snackbar(e instanceof ApiError ? e.message : 'Não foi possível guardar');
            if (e instanceof ApiError && e.code === 'DUPLICATE') markHandled(d.key);
            return false;
          }
        },

        dismiss: (d) => markHandled(d.key),
      };
    },
    {
      name: 'ds.sms.v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ enabled: s.enabled, handled: s.handled, lastScanAt: s.lastScanAt, promptDismissed: s.promptDismissed }),
    },
  ),
);
