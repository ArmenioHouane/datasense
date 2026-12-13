import { create } from 'zustand';
import type { Catalog, DataPackage, Operator, OperatorId } from '../api/types';
import { api } from '../rn/api';
import { catalogCache, readJson, writeJson } from '../rn/storage';
import { isLocalUrl, getApiUrl } from '../rn/server';
import { isNewerOrEqual, loadRemoteCatalog, mergeCatalog, type RemoteCache } from '../api/remoteCatalog';
import { applyCatalogOverride } from '../../server/src/domain/catalog';

/** Último catálogo base (embutido/servidor), sem o remoto por cima. */
let base: Catalog | null = null;
const REMOTE_KEY = 'ds.catalog.remote.v1';

/** Catálogo remoto opcional (EXPO_PUBLIC_CATALOG_URL) por cima do base; qualquer falha → base. */
async function withRemote(base: Catalog, force?: boolean): Promise<Catalog> {
  try {
    const remote = await loadRemoteCatalog(
      { url: process.env.EXPO_PUBLIC_CATALOG_URL, load: () => readJson<RemoteCache>(REMOTE_KEY), save: (c) => writeJson(REMOTE_KEY, c) },
      { force },
    );
    if (!remote || !isNewerOrEqual(remote.version, base.version)) return base;
    const local = isLocalUrl(getApiUrl());
    const merged = mergeCatalog(base, remote, !local);
    // Modo local: a API embutida valida packageId contra o seu PACKAGES — alimenta-o com o catálogo validado.
    if (local) applyCatalogOverride(merged.packages);
    return merged;
  } catch {
    return base;
  }
}

type S = {
  catalog: Catalog | null;
  updatedAt: number | null;
  loading: boolean;
  error: string | null;
  /** Cache local primeiro; depois revalida com ETag (304 = sem alterações). */
  load: (force?: boolean) => Promise<{ changed: boolean } | null>;
};

export const useCatalogStore = create<S>()((set, get) => ({
  catalog: null,
  updatedAt: null,
  loading: false,
  error: null,
  load: async (force) => {
    if (get().loading) return null;
    set({ loading: true, error: null });
    try {
      if (!base) {
        const cached = await catalogCache.load();
        if (cached) {
          base = cached.catalog;
          set({ catalog: await withRemote(base, force) });
        }
      }
      // O ETag é sempre o da versão base (a mesclada com o remoto tem outra versão).
      const fresh = await api.catalog(base ? `"${base.version}"` : undefined);
      if (fresh) {
        base = fresh;
        await catalogCache.save({ etag: `"${fresh.version}"`, catalog: fresh });
        set({ catalog: await withRemote(fresh, force), updatedAt: Date.now() });
        return { changed: true };
      }
      const prev = get().catalog;
      const next = base ? await withRemote(base, force) : prev;
      set({ catalog: next, updatedAt: Date.now() });
      return { changed: next?.version !== prev?.version };
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Erro ao carregar o catálogo' });
      return null;
    } finally {
      set({ loading: false });
    }
  },
}));

const index = new WeakMap<Catalog, Map<string, DataPackage>>();
export function pkgMap(c: Catalog): Map<string, DataPackage> {
  let m = index.get(c);
  if (!m) {
    m = new Map(c.packages.map((p) => [p.id, p]));
    index.set(c, m);
  }
  return m;
}

/** Pacote por id (null se o catálogo ainda não carregou ou o pacote deixou de existir). */
export function usePackage(id: string | null | undefined): DataPackage | null {
  const c = useCatalogStore((s) => s.catalog);
  return c && id ? (pkgMap(c).get(id) ?? null) : null;
}

export function operatorOf(c: Catalog | null, id: OperatorId): Operator | null {
  return c?.operators.find((o) => o.id === id) ?? null;
}

export const POPULAR: Record<OperatorId, string[]> = {
  vodacom: ['v-diario20', 'v-semanal200', 'v-mensal500'],
  movitel: [],
  tmcel: ['t-netgirodiario20', 't-netgirosemanal100', 't-netgiromensal200'],
};

/** Pacotes à venda de uma operadora (exclui retirados). */
export function sellablePackages(c: Catalog | null, op: OperatorId): DataPackage[] {
  return c?.packages.filter((p) => p.operator === op && !p.retired) ?? [];
}

/** Texto curto das restrições/bónus de um pacote (ex.: “Só WhatsApp e Facebook”, “+190 MB 18h–6h”). */
export function packageNotes(p: DataPackage): string[] {
  const out: string[] = [];
  if (p.apps) out.push(`Só ${p.apps.length > 2 ? p.apps.slice(0, -1).join(', ') + ' e ' + p.apps.at(-1) : p.apps.join(' e ')}`);
  if (p.bonus) out.push(`+${p.bonus.mb >= 1000 ? (p.bonus.mb / 1024).toFixed(p.bonus.mb % 1024 ? 1 : 0).replace('.', ',') + ' GB' : p.bonus.mb + ' MB'} das ${p.bonus.fromHour}h às ${p.bonus.toHour}h`);
  if (p.plan === 'postpaid') out.push('Pós-pago · mensalidade');
  return out;
}

export type SortKey = 'price' | 'pricePerGb' | 'volume' | 'validity';
export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'price', label: 'Preço' },
  { key: 'pricePerGb', label: 'MZN/GB' },
  { key: 'volume', label: 'Mais GB' },
  { key: 'validity', label: 'Validade' },
];
const validityDays = (p: DataPackage) => (p.unlimitedValidity ? Infinity : p.hours ? p.hours / 24 : (p.days ?? 0));

export function sortPackages(list: DataPackage[], key: SortKey): DataPackage[] {
  const s = [...list];
  if (key === 'price') return s.sort((a, b) => a.price - b.price);
  if (key === 'pricePerGb') return s.sort((a, b) => a.price / a.gb - b.price / b.gb);
  if (key === 'volume') return s.sort((a, b) => b.gb - a.gb);
  return s.sort((a, b) => validityDays(a) - validityDays(b));
}

export function searchPackages(list: DataPackage[], query: string, label: (p: DataPackage) => string): DataPackage[] {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const compact = q.replace(/\s/g, '').replace(',', '.');
  return list.filter((p) => {
    const hay = `${p.name} ${label(p)} ${p.price} ${p.category}`.toLowerCase();
    return hay.includes(q) || hay.replace(/\s/g, '').replace(/,/g, '.').includes(compact);
  });
}

export function bestValue(list: DataPackage[]): DataPackage | null {
  return list.filter((p) => !p.unlimitedValidity && !p.apps && p.plan === 'prepaid').reduce<DataPackage | null>((b, p) => (!b || p.price / p.gb < b.price / b.gb ? p : b), null);
}
