import { create } from 'zustand';

type S = { visible: boolean; title: string; body: string; show: (title: string, body: string) => void; hide: () => void };
export const useSuccess = create<S>()((set) => ({ visible: false, title: '', body: '', show: (title, body) => set({ visible: true, title, body }), hide: () => set({ visible: false }) }));

/** Mostra a confirmação animada (✓ + confetti) e esconde-a sozinha. */
export function celebrate(title: string, body: string, ms = 1500): void {
  const { show, hide } = useSuccess.getState();
  show(title, body);
  setTimeout(hide, ms);
}
