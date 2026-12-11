import { create } from 'zustand';
import type { OperatorId, RecordSource } from '../api/types';

/** Rascunho do fluxo de registo (não persistido). */
type Draft = {
  operator: OperatorId;
  category: string;
  packageId: string | null;
  activatedAt: number;
  source: RecordSource;
  /** Registo em edição (corrigir a hora) ou null para um registo novo. */
  editingId: string | null;
  setOperator: (op: OperatorId, firstCategory: string) => void;
  setCategory: (c: string) => void;
  pick: (id: string | null) => void;
  setActivatedAt: (t: number) => void;
  prefill: (p: Partial<Pick<Draft, 'operator' | 'category' | 'packageId' | 'activatedAt' | 'source' | 'editingId'>>) => void;
};

export const useRegisterDraft = create<Draft>()((set) => ({
  operator: 'vodacom',
  category: 'Semanal',
  packageId: null,
  activatedAt: Date.now() - 3_600_000,
  source: 'catalog',
  editingId: null,
  setOperator: (operator, firstCategory) => set({ operator, category: firstCategory }),
  setCategory: (category) => set({ category }),
  pick: (packageId) => set({ packageId }),
  setActivatedAt: (activatedAt) => set({ activatedAt }),
  prefill: (p) => set(p),
}));
