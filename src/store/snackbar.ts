import { create } from 'zustand';

export type SnackbarMessage = { id: number; text: string; actionLabel?: string; onAction?: () => void; duration: number };
type S = { current: SnackbarMessage | null; show: (text: string, action?: { label: string; onPress: () => void }) => void; dismiss: (id?: number) => void };

let n = 0;
export const useSnackbar = create<S>()((set) => ({
  current: null,
  show: (text, action) => set({ current: { id: ++n, text, actionLabel: action?.label, onAction: action?.onPress, duration: action ? 5000 : 2600 } }),
  /** Com `id`, só fecha se ainda for essa mensagem (uma ação pode ter mostrado outra). */
  dismiss: (id) => set((s) => (id == null || s.current?.id === id ? { current: null } : s)),
}));

/** Atalho para usar fora de componentes. */
export const snackbar = (text: string, action?: { label: string; onPress: () => void }) => useSnackbar.getState().show(text, action);
