import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';

export type Resource<T> = {
  data: T | undefined;
  /** Primeiro carregamento (mostrar skeleton). */
  loading: boolean;
  /** Recarregamento com dados já visíveis (pull-to-refresh). */
  refreshing: boolean;
  error: ApiError | null;
  reload: () => Promise<void>;
  /** Atualização otimista local. */
  mutate: (fn: (d: T | undefined) => T | undefined) => void;
};

/**
 * Carrega dados da API com estados de carregamento/erro, cancela respostas antigas
 * (troca rápida de filtros) e mantém os dados anteriores visíveis durante recarregamentos.
 */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): Resource<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const seq = useRef(0);
  const ctrl = useRef<AbortController | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const run = useCallback(async (isRefresh: boolean) => {
    const id = ++seq.current;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const d = await loadRef.current(c.signal);
      if (id === seq.current) setData(d);
    } catch (e) {
      if (id !== seq.current || c.signal.aborted) return;
      setError(e instanceof ApiError ? e : new ApiError(0, 'UNEXPECTED', 'Algo correu mal. Tenta novamente.'));
    } finally {
      if (id === seq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void run(false);
    return () => ctrl.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading: loading && data === undefined, refreshing: refreshing || (loading && data !== undefined), error, reload: () => run(true), mutate: (fn) => setData((d) => fn(d)) };
}

export type Notify = (text: string, action?: { label: string; onPress: () => void }) => void;

/**
 * Executa uma operação com feedback: impede toques repetidos, mostra o erro
 * do servidor (ou de rede) e devolve null em caso de falha.
 */
export function useAction<A extends unknown[], R>(fn: (...a: A) => Promise<R>, notify: Notify, opts: { success?: string | ((r: R) => string) } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const busyRef = useRef(false);
  const run = useCallback(
    async (...a: A): Promise<R | null> => {
      if (busyRef.current) return null;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        const r = await fn(...a);
        const msg = typeof opts.success === 'function' ? opts.success(r) : opts.success;
        if (msg) notify(msg);
        return r;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, 'UNEXPECTED', 'Algo correu mal. Tenta novamente.');
        setError(err);
        if (err.kind !== 'validation' || !err.details) notify(err.message);
        return null;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn, notify],
  );
  return { run, busy, error, fieldError: (f: string) => error?.details?.[f] ?? null };
}
