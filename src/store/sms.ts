import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError } from '../api/client';
import { cancelSmsNightly, HAS_NATIVE, markSmsScanned, readInbox, requestSmsPermission, scheduleSmsNightly, smsPermissionGranted } from '../native/device';
import { logEvent, reportError } from '../diagnostics';
import { callSmsAssist } from '../rn/smsAssist';
import { parseAiFields, syntheticInbox } from '../sms/assist';
import { buildDetections, findUnrecognized, type AnalysisCache, type Detection, type Unrecognized } from '../sms/detect';
import { useCatalogStore, pkgMap } from './catalog';
import { useDataStore } from './data';
import { useSessionStore } from './session';
import { snackbar } from './snackbar';
import { celebrate } from './success';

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
  /** SMS de operadora que o leitor não percebeu (texto já limpo de dados pessoais; só no telemóvel). */
  unrecognized: Unrecognized[];
  /** O utilizador aceitou enviar texto limpo à IA quando pede ajuda (nunca é automático). */
  aiConsent: boolean;
  /** Chave da SMS em análise pela IA. */
  assisting: string | null;
  assist: (u: Unrecognized) => Promise<boolean>;
  setAiConsent: (v: boolean) => void;
  dismissUnrecognized: (key: string) => void;
  enable: () => Promise<boolean>;
  disable: () => void;
  refreshPermission: () => Promise<boolean>;
  scan: () => Promise<number>;
  /** Regista o pacote (activation) ou aplica o saldo (balance). `packageId` para escolher entre candidatos. */
  accept: (d: Detection, packageId?: string) => Promise<boolean>;
  dismiss: (d: Detection) => void;
};

const MAX_HANDLED = 500;

/** Resolve quando o store de dados deixa de estar a carregar (ou ao fim de 10 s, para nunca prender a leitura). */
function whenDataIdle(): Promise<void> {
  return new Promise((resolve) => {
    let unsub: () => void = () => undefined;
    const timer = setTimeout(() => {
      unsub();
      resolve();
    }, 10_000);
    unsub = useDataStore.subscribe((s) => {
      if (s.loading) return;
      clearTimeout(timer);
      unsub();
      resolve();
    });
    if (!useDataStore.getState().loading) {
      clearTimeout(timer);
      unsub();
      resolve();
    }
  });
}

export const useSmsStore = create<S>()(
  persist(
    (set, get) => {
      const markHandled = (key: string) => set((s) => ({ handled: [key, ...s.handled.filter((k) => k !== key)].slice(0, MAX_HANDLED), detections: s.detections.filter((d) => d.key !== key), unrecognized: s.unrecognized.filter((u) => u.key !== key) }));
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
        unrecognized: [],
        aiConsent: false,
        assisting: null,
        setAiConsent: (v) => set({ aiConsent: v }),
        dismissUnrecognized: (key) => markHandled(key),
        assist: async (u) => {
          const catalog = useCatalogStore.getState().catalog;
          const user = useSessionStore.getState().user;
          if (get().assisting || !catalog || !user) return false;
          set({ assisting: u.key });
          try {
            const fields = parseAiFields(await callSmsAssist({ text: u.body, operator: user.operator }));
            const syn = fields ? syntheticInbox(u, fields, u.date) : null;
            if (!syn) {
              snackbar('A IA também não percebeu esta SMS.');
              return false;
            }
            const found = buildDetections([syn], catalog, useDataStore.getState().records, { handled: new Set(get().handled), operator: user.operator, now: Date.now() });
            if (!found.length) {
              snackbar('Não encontrei nenhum pacote do catálogo que corresponda.');
              return false;
            }
            // A chave continua a ser a da SMS original: confirmar não duplica e «tratada» esconde-a daqui.
            const det: Detection = { ...found[0]!, key: u.key };
            set((s) => ({ detections: [det, ...s.detections.filter((d) => d.key !== u.key)], unrecognized: s.unrecognized.filter((x) => x.key !== u.key) }));
            return true;
          } catch (e) {
            reportError('sms-ai', e);
            snackbar('Não foi possível falar com o assistente. Tenta mais tarde.');
            return false;
          } finally {
            set({ assisting: null });
          }
        },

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

        disable: () => {
          cancelSmsNightly();
          set({ enabled: false, detections: [], unrecognized: [] });
        },

        scan: async () => {
          const st = get();
          const catalog = useCatalogStore.getState().catalog;
          const user = useSessionStore.getState().user;
          if (!HAS_NATIVE || !st.enabled || st.scanning || !catalog || !user) return 0;
          set({ scanning: true, error: null });
          try {
            // Sem os registos do servidor não dá para saber o que já está registado: espera pelo carregamento em curso
            // (subscrição, sem polling) ou faz ele próprio o refresh.
            if (useDataStore.getState().loading) await whenDataIdle();
            if (!useDataStore.getState().loaded) await useDataStore.getState().refresh();
            if (!useDataStore.getState().loaded) return 0;
            const now = Date.now();
            const knownSenders = catalog.operators.flatMap((o) => o.smsSenders);
            // O filtro por remetente de operadora é feito no nativo: mensagens pessoais nunca chegam aqui.
            const inbox = await readInbox(now - 30 * 86_400_000, 400, knownSenders);
            // Uma só análise por SMS: a cache é partilhada por buildDetections e findUnrecognized.
            const opts = { handled: new Set(get().handled), operator: user.operator, now, cache: new Map() as AnalysisCache };
            const detections = buildDetections(inbox, catalog, useDataStore.getState().records, opts);
            const unrecognized = findUnrecognized(inbox, catalog, detections, opts);
            set({ detections, unrecognized, lastScanAt: now, permission: 'granted' });
            // Só contadores e remetentes de operadora: nunca o texto das SMS.
            const senders = [...new Set(unrecognized.map((u) => u.sender).filter(Boolean))].slice(0, 5).join(', ');
            logEvent('info', 'sms', `leitura: ${inbox.length} SMS · ${detections.length} por confirmar · ${unrecognized.length} não percebidas${senders ? ` (${senders})` : ''}`);
            // A verificação diária das 22h só conta o que chegar depois desta leitura.
            markSmsScanned(now);
            scheduleSmsNightly(knownSenders);
            return detections.length;
          } catch (e) {
            const code = (e as { code?: string } | null)?.code;
            if (code === 'ERR_PERMISSION') cancelSmsNightly();
            if (code === 'ERR_PERMISSION') set({ permission: 'denied', enabled: false, detections: [], error: 'A autorização para ler SMS foi retirada.' });
            else set({ error: 'Não foi possível ler as SMS.' });
            reportError('sms-scan', e);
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
              const r = await data.register({ packageId, activatedAt: Math.min(d.activatedAt, Date.now()), mode: 'accumulate', source: 'sms', ...(d.chargedMt != null ? { chargedMt: d.chargedMt } : {}) }, d.key);
              markHandled(d.key);
              if (!r.queued) celebrate('Pacote registado', `${p?.name ?? 'Pacote'} · lido da SMS da operadora`);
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
              if (!r.queued) celebrate('Saldo atualizado', 'Conciliação recalculada com o saldo da SMS');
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
      partialize: (s) => ({ enabled: s.enabled, handled: s.handled, lastScanAt: s.lastScanAt, promptDismissed: s.promptDismissed, unrecognized: s.unrecognized, aiConsent: s.aiConsent }),
    },
  ),
);
