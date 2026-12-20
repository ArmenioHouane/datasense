import { useMemo } from 'react';
import { create } from 'zustand';
import { ApiError } from '../api/client';
import type { CreateRecordBody, HistoryFilter, MonthSummary, PackageRecord } from '../api/types';
import { optimisticRecord, uid, type OutboxOp } from '../sync/outbox';
import { syncUsage } from '../sync/usageSync';
import { api, outbox } from '../rn/api';
import { outboxStorage, readJson, usageCursor, writeJson } from '../rn/storage';
import { getApiUrl, isLocalUrl } from '../rn/server';
import { getInstallId, INSTALL_ID_KEY } from '../assistant/installId';
import { hasUsageAccess, usageSource } from '../native/device';
import { pkgMap, useCatalogStore } from './catalog';
import { snackbar } from './snackbar';
import { reportError } from '../diagnostics/log';

const isOffline = (e: unknown) => e instanceof ApiError && (e.kind === 'network' || e.kind === 'timeout' || (e.kind === 'server' && e.status >= 502));

type Cached = { records: PackageRecord[]; months: MonthSummary[]; at: number; etag?: string };

/** ETag da última lista de registos recebida (pedido condicional: 304 = nada mudou, não regrava nada). */
let recordsEtag: string | null = null;
/** Id estável desta instalação (partilhado com o assistente): o servidor soma o consumo de vários telemóveis. */
let deviceIdPromise: Promise<string> | null = null;
const deviceId = () => (deviceIdPromise ??= getInstallId({ read: () => readJson<string>(INSTALL_ID_KEY), write: (v) => writeJson(INSTALL_ID_KEY, v) }));
/** No modo local a API corre na própria app (SQLite síncrono): lotes pequenos deixam a interface respirar. */
const usageChunk = () => (isLocalUrl(getApiUrl()) ? 250 : 2000);

type S = {
  records: PackageRecord[];
  months: MonthSummary[];
  loaded: boolean;
  loading: boolean;
  error: ApiError | null;
  offline: boolean;
  syncedAt: number | null;
  pendingOps: OutboxOp[];
  syncing: boolean;
  /** Última sincronização do consumo medido pelo Android (ms) e se está a decorrer. */
  usageSyncedAt: number | null;
  usageSyncing: boolean;
  /** Último erro ao sincronizar o consumo (null = última tentativa correu bem). Nunca é engolido em silêncio. */
  usageError: { message: string; at: number } | null;
  /** Incrementa quando os dados mudam (os ecrãs de consumo/insights recarregam). */
  version: number;
  hydrate: () => Promise<void>;
  refresh: () => Promise<void>;
  /** `key`: chave de idempotência estável (ex.: SMS) — repetir nunca duplica. */
  register: (b: CreateRecordBody, key?: string) => Promise<{ id: string; queued: boolean; replaced: string[] }>;
  remove: (id: string) => Promise<{ queued: boolean }>;
  addReading: (id: string, remainingGb: number, source: 'ussd' | 'sms' | 'manual') => Promise<{ queued: boolean }>;
  /** Envia a fila; devolve quantas operações continuam pendentes. */
  flush: () => Promise<number>;
  syncUsage: (force?: boolean) => Promise<number>;
  reset: () => void;
};

const empty = { records: [], months: [], loaded: false, loading: false, error: null, offline: false, syncedAt: null, pendingOps: [], syncing: false, usageSyncedAt: null, usageSyncing: false, usageError: null, version: 0 };

export const useDataStore = create<S>()((set, get) => {
  const bump = () => set((s) => ({ version: s.version + 1 }));
  const loadOps = async () => set({ pendingOps: await outboxStorage.load() });
  // A fila notifica com o conteúdo atual: não é preciso reler o AsyncStorage a cada gravação.
  outbox.subscribe((_n, ops) => set({ pendingOps: ops }));

  return {
    ...empty,
    hydrate: async () => {
      const c = await readJson<Cached>('ds.records.v1');
      if (c && !get().loaded) {
        recordsEtag = c.etag ?? null;
        set({ records: c.records, months: c.months, syncedAt: c.at, loaded: true });
      }
      await loadOps();
    },
    refresh: async () => {
      if (get().loading) return;
      set({ loading: true, error: null });
      try {
        const known = get().loaded ? recordsEtag : null;
        const { data: r, etag } = await api.records.listConditional('all', known);
        const at = Date.now();
        if (!r) {
          // 304: nada mudou — não substitui o estado, não regrava o JSON e não recarrega os ecrãs.
          set({ loaded: true, offline: false, syncedAt: at });
        } else {
          recordsEtag = etag;
          set({ records: r.records, months: r.months, loaded: true, offline: false, syncedAt: at });
          await writeJson('ds.records.v1', { records: r.records, months: r.months, at, ...(etag ? { etag } : {}) } satisfies Cached);
          bump();
        }
        // A rede voltou (este pedido passou): envia o que ficou na fila sem esperar pelo próximo intervalo.
        if (get().pendingOps.length && !get().syncing) void get().flush();
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, 'UNEXPECTED', 'Algo correu mal.');
        set({ error: err, offline: isOffline(e) });
      } finally {
        set({ loading: false });
      }
    },
    register: async (b, idemKey) => {
      const key = idemKey ?? uid();
      try {
        const r = await api.records.create(b, key);
        await get().refresh();
        return { id: r.record.id, queued: false, replaced: r.replaced };
      } catch (e) {
        if (!isOffline(e)) throw e;
        const tempId = 'tmp-' + key;
        await outbox.enqueue({ id: key, at: Date.now(), type: 'createRecord', tempId, body: b });
        set({ offline: true });
        bump();
        return { id: tempId, queued: true, replaced: [] };
      }
    },
    remove: async (id) => {
      if (id.startsWith('tmp-')) {
        await outbox.enqueue({ id: uid(), at: Date.now(), type: 'deleteRecord', recordId: id });
        bump();
        return { queued: true };
      }
      try {
        await api.records.remove(id);
        await get().refresh();
        return { queued: false };
      } catch (e) {
        if (!isOffline(e)) throw e;
        await outbox.enqueue({ id: uid(), at: Date.now(), type: 'deleteRecord', recordId: id });
        set({ offline: true });
        bump();
        return { queued: true };
      }
    },
    addReading: async (id, remainingGb, source) => {
      try {
        if (id.startsWith('tmp-')) throw new ApiError(0, 'NETWORK', 'pendente');
        await api.records.reading(id, remainingGb, source);
        await get().refresh();
        return { queued: false };
      } catch (e) {
        if (!isOffline(e)) throw e;
        await outbox.enqueue({ id: uid(), at: Date.now(), type: 'reading', recordId: id, remainingGb, source });
        bump();
        return { queued: true };
      }
    },
    flush: async () => {
      if (get().syncing) return get().pendingOps.length;
      if (!(await outbox.size())) return 0;
      set({ syncing: true });
      try {
        const r = await outbox.flush();
        for (const f of r.failed) snackbar(`Não foi possível sincronizar: ${f.error.message}`);
        if (r.sent > 0) {
          snackbar(r.sent === 1 ? '1 alteração sincronizada' : `${r.sent} alterações sincronizadas`);
          await get().refresh();
        }
        if (r.remaining) set({ offline: true });
        return r.remaining;
      } finally {
        set({ syncing: false });
      }
    },
    syncUsage: async (force = false) => {
      const st = get();
      if (!usageSource || st.usageSyncing) return 0;
      if (!force && !st.usageError && st.usageSyncedAt !== null && Date.now() - st.usageSyncedAt < 30_000) return 0;
      if (!(await hasUsageAccess())) return 0;
      set({ usageSyncing: true });
      try {
        const r = await syncUsage(api, usageSource, usageCursor, Date.now(), { deviceId: await deviceId(), chunk: usageChunk() });
        set({ usageSyncedAt: Date.now(), usageError: null });
        // Os ecrãs de consumo só recarregam quando houve medições novas ou revistas (não a cada reenvio das últimas horas).
        if (r.changed) bump();
        return r.sent;
      } catch (e) {
        // Sem rede é normal (a próxima tentativa recupera); qualquer outro erro fica visível para diagnóstico.
        if (!isOffline(e)) {
          set({ usageError: { message: e instanceof Error ? e.message : String(e), at: Date.now() } });
          reportError('usage-sync', e);
        }
        return 0;
      } finally {
        set({ usageSyncing: false });
      }
    },
    reset: () => {
      recordsEtag = null;
      set({ ...empty });
    },
  };
});

/** Registos visíveis: servidor + criados sem rede − apagados sem rede. */
export function useVisibleRecords(): PackageRecord[] {
  const records = useDataStore((s) => s.records);
  const ops = useDataStore((s) => s.pendingOps);
  const catalog = useCatalogStore((s) => s.catalog);
  return useMemo(() => {
    const deleted = new Set(ops.flatMap((o) => (o.type === 'deleteRecord' ? [o.recordId] : [])));
    const created = catalog
      ? ops.flatMap((o) => {
          if (o.type !== 'createRecord') return [];
          const p = pkgMap(catalog).get(o.body.packageId);
          return p ? [optimisticRecord(o.tempId, o.body.packageId, o.body.activatedAt, p, o.body.source)] : [];
        })
      : [];
    return [...created, ...records.filter((r) => !deleted.has(r.id))].sort((a, b) => b.activatedAt - a.activatedAt);
  }, [records, ops, catalog]);
}

/** Mesmas regras do servidor (GET /v1/records?status=…). */
export function matchesFilter(f: HistoryFilter, r: PackageRecord): boolean {
  if (f === 'all') return true;
  if (f === 'active') return r.status === 'active' || r.status === 'scheduled';
  if (f === 'expired') return r.status === 'expired' || r.status === 'replaced';
  return r.lostGb > 0.1;
}

/** Pacote ativo mais antigo (é o que a operadora gasta primeiro). */
export function activeOf(records: PackageRecord[]): PackageRecord | null {
  return records.filter((r) => r.status === 'active').sort((a, b) => a.activatedAt - b.activatedAt)[0] ?? null;
}
