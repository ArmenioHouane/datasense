import { create } from 'zustand';

type S = { visible: boolean; title: string; body: string; show: (title: string, body: string) => void; hide: () => void };
export const useSuccess = create<S>()((set) => ({ visible: false, title: '', body: '', show: (title, body) => set({ visible: true, title, body }), hide: () => set({ visible: false }) }));
