import { useEffect, useState } from 'react';
import { formatGb } from '@/domain/format';
import { unitPrefs, useSessionStore } from '@/store/session';
import { activeOf, useVisibleRecords } from '@/store/data';

/** Hora atual, atualizada a cada `ms` (contagens decrescentes). */
export function useNow(ms = 1000): number {
  const [t, setT] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

/** Formatador de GB que respeita Definições › Unidades. */
export function useGb(): (gb: number) => string {
  const settings = useSessionStore((s) => s.settings);
  const prefs = unitPrefs(settings);
  return (gb: number) => formatGb(gb, prefs);
}

/** Pacote ativo (o mais antigo ainda válido). */
export function useActiveRecord() {
  return activeOf(useVisibleRecords());
}
