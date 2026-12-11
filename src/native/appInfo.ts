import { useEffect, useState } from 'react';
import DataSenseNative from '../../modules/datasense-native';

export type AppMeta = { icon: string | null; system: boolean };

const cache = new Map<string, AppMeta>();
const PSEUDO = /^(android$|uid:)/; // «Sistema Android» e UIDs sem pacote

/** Metadados já conhecidos (ícone real e se é serviço do sistema). Sem módulo nativo, só reconhece os pseudo-pacotes. */
export function metaOf(pkg: string): AppMeta | undefined {
  return cache.get(pkg) ?? (PSEUDO.test(pkg) ? { icon: null, system: true } : undefined);
}

/** Pede ao Android os ícones e o tipo das apps indicadas (uma vez por pacote por sessão). */
export function useAppMeta(packages: string[]): number {
  const [version, setVersion] = useState(0);
  const key = packages.join('|');
  useEffect(() => {
    const missing = packages.filter((p) => !cache.has(p) && !PSEUDO.test(p));
    if (!DataSenseNative || !missing.length) return;
    let alive = true;
    void DataSenseNative.getAppInfo(missing)
      .then((r) => {
        for (const p of missing) cache.set(p, r[p] ?? { icon: null, system: false });
        if (alive) setVersion((v) => v + 1);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return version;
}
