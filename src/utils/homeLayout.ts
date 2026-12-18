import { create } from 'zustand';
import { readJson, writeJson } from '@/rn/storage';

/** Cartões do Início que se podem esconder/reordenar (o cartão do pacote ativo é sempre o primeiro). */
export type HomeCardId = 'topApps' | 'pace' | 'total' | 'insights' | 'month';

export const HOME_CARDS: { id: HomeCardId; title: string; subtitle: string }[] = [
  { id: 'topApps', title: 'Apps com mais consumo', subtitle: 'As 3 apps que mais gastam neste pacote' },
  { id: 'pace', title: 'Ritmo diário e 2.º plano', subtitle: 'Quanto gastas por dia e em segundo plano' },
  { id: 'total', title: 'Consumo total do telemóvel', subtitle: 'Dados móveis e Wi‑Fi, hoje, 7 e 30 dias' },
  { id: 'insights', title: 'Para ti', subtitle: 'Sugestões e alertas' },
  { id: 'month', title: 'Resumo do mês', subtitle: 'Gasto, GB usados e GB expirados' },
];

const DEFAULT_ORDER: HomeCardId[] = HOME_CARDS.map((c) => c.id);
const KEY = 'ds.homeLayout.v1';

type Saved = { order?: string[]; hidden?: string[] };
type S = {
  order: HomeCardId[];
  hidden: HomeCardId[];
  loaded: boolean;
  load: () => Promise<void>;
  toggle: (id: HomeCardId) => void;
  move: (id: HomeCardId, dir: -1 | 1) => void;
  reset: () => void;
};

const valid = (x: string): x is HomeCardId => (DEFAULT_ORDER as string[]).includes(x);

/** Normaliza o que veio do disco: ids desconhecidos saem, os novos entram no fim. */
export function normalizeLayout(saved: Saved | null): { order: HomeCardId[]; hidden: HomeCardId[] } {
  const order = (saved?.order ?? []).filter(valid).filter((x, i, a) => a.indexOf(x) === i);
  for (const id of DEFAULT_ORDER) if (!order.includes(id)) order.push(id);
  return { order, hidden: (saved?.hidden ?? []).filter(valid) };
}

const persist = (s: { order: HomeCardId[]; hidden: HomeCardId[] }) => {
  void Promise.resolve(writeJson(KEY, { order: s.order, hidden: s.hidden })).catch(() => undefined);
};

let loading: Promise<void> | null = null;

/** Personalização do Início, só neste telemóvel (AsyncStorage, chave própria). */
export const useHomeLayout = create<S>()((set, get) => ({
  order: DEFAULT_ORDER,
  hidden: [],
  loaded: false,
  load: () => {
    if (!loading) {
      loading = readJson<Saved>(KEY)
        .then((v) => set({ ...normalizeLayout(v), loaded: true }))
        .catch(() => set({ loaded: true }));
    }
    return loading;
  },
  toggle: (id) => {
    const hidden = get().hidden.includes(id) ? get().hidden.filter((x) => x !== id) : [...get().hidden, id];
    set({ hidden });
    persist({ order: get().order, hidden });
  },
  move: (id, dir) => {
    const order = [...get().order];
    const i = order.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    set({ order });
    persist({ order, hidden: get().hidden });
  },
  reset: () => {
    set({ order: DEFAULT_ORDER, hidden: [] });
    persist({ order: DEFAULT_ORDER, hidden: [] });
  },
}));
