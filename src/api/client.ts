import type { Tokens } from './types.ts';

/** Erro normalizado — os ecrãs mostram `message` e decidem pelo `kind`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly kind: 'network' | 'timeout' | 'auth' | 'validation' | 'conflict' | 'rate' | 'server' | 'not_found';
  readonly details: Record<string, string> | undefined;
  constructor(status: number, code: string, message: string, details?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.kind =
      code === 'NETWORK' ? 'network' : code === 'TIMEOUT' ? 'timeout' : status === 401 ? 'auth' : status === 404 ? 'not_found' : status === 409 ? 'conflict' : status === 429 ? 'rate' : status >= 400 && status < 500 ? 'validation' : 'server';
  }
  /** Pode ser repetido mais tarde sem mudar nada (fila offline). */
  get retryable() {
    return this.kind === 'network' || this.kind === 'timeout' || this.kind === 'server' || this.kind === 'rate';
  }
}

export type TokenStore = {
  get(): Promise<Tokens | null>;
  set(t: Tokens | null): Promise<void>;
};

export type ClientOptions = {
  /** URL da API; função para poder mudar em tempo de execução (servidor de teste). */
  baseUrl: string | (() => string);
  tokens: TokenStore;
  /** Chamado quando a sessão deixa de ser recuperável (refresh falhou com 401). */
  onSessionExpired?: () => void;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

type Req = { method?: string; body?: unknown; query?: Record<string, string | number | undefined>; auth?: boolean; idempotencyKey?: string; signal?: AbortSignal; timeoutMs?: number; raw?: boolean; headers?: Record<string, string>; /** Chamado com a resposta (200 ou 304) antes de a consumir — para ler cabeçalhos como o ETag. */ onResponse?: (res: Response) => void };

const SAFE = new Set(['GET', 'HEAD']);

/**
 * Monta o URL do pedido sem usar `URL`: a implementação do React Native acrescenta “/” ao fim
 * de caminhos sem query (`/v1/me` → `/v1/me/`), o que no telemóvel daria 404 em todas as rotas.
 */
export function buildUrl(baseUrl: string, path: string, query?: Record<string, string | number | undefined>): string {
  const qs = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return baseUrl.replace(/\/+$/, '') + path + (qs ? `?${qs}` : '');
}

export function createClient(o: ClientOptions) {
  // Resolvido em cada pedido (permite intercetar/simular a rede).
  const f: typeof fetch = (input, init) => (o.fetchImpl ?? globalThis.fetch)(input, init);
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = o.timeoutMs ?? 15_000;
  let refreshing: Promise<Tokens | null> | null = null;

  async function once(path: string, r: Req, token: string | null): Promise<Response> {
    const url = buildUrl(typeof o.baseUrl === 'function' ? o.baseUrl() : o.baseUrl, path, r.query);
    const headers: Record<string, string> = { accept: 'application/json', ...(r.headers ?? {}) };
    if (token) headers.authorization = `Bearer ${token}`;
    if (r.idempotencyKey) headers['idempotency-key'] = r.idempotencyKey;
    if (r.body !== undefined) headers['content-type'] = 'application/json';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), r.timeoutMs ?? timeoutMs);
    const onAbort = () => ctrl.abort(r.signal?.reason);
    r.signal?.addEventListener('abort', onAbort);
    try {
      return await f(url, { method: r.method ?? 'GET', headers, body: r.body === undefined ? undefined : JSON.stringify(r.body), signal: ctrl.signal });
    } catch (e) {
      if (r.signal?.aborted) throw e;
      if (ctrl.signal.aborted) throw new ApiError(0, 'TIMEOUT', 'O servidor demorou a responder. Tenta novamente.');
      throw new ApiError(0, 'NETWORK', 'Sem ligação à internet. Verifica a rede e tenta novamente.');
    } finally {
      clearTimeout(timer);
      r.signal?.removeEventListener('abort', onAbort);
    }
  }

  async function toError(res: Response): Promise<ApiError> {
    type ErrBody = { error?: { code?: string; message?: string; details?: Record<string, string> } };
    let body: ErrBody | null = null;
    try {
      body = (await res.json()) as ErrBody;
    } catch {
      /* resposta não-JSON (proxy, HTML de erro…) */
    }
    const e = body?.error;
    if (e?.code && e.message) return new ApiError(res.status, e.code, e.message, e.details);
    return new ApiError(res.status, 'UNEXPECTED', res.status >= 500 ? 'O serviço está temporariamente indisponível.' : 'Resposta inesperada do servidor.');
  }

  /** Um único refresh em curso, partilhado por pedidos paralelos. */
  function refresh(): Promise<Tokens | null> {
    refreshing ??= (async () => {
      try {
        const t = await o.tokens.get();
        if (!t) return null;
        const res = await once('/v1/auth/refresh', { method: 'POST', body: { refreshToken: t.refreshToken } }, null);
        if (res.status === 401) {
          await o.tokens.set(null);
          o.onSessionExpired?.();
          return null;
        }
        if (!res.ok) throw await toError(res);
        const { tokens } = (await res.json()) as { tokens: Tokens };
        await o.tokens.set(tokens);
        return tokens;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  async function request<T>(path: string, r: Req = {}): Promise<T> {
    const method = r.method ?? 'GET';
    const auth = r.auth ?? true;
    // GET e pedidos com chave de idempotência podem ser repetidos com segurança.
    const attempts = SAFE.has(method) || r.idempotencyKey ? 3 : 1;
    let lastErr: ApiError | null = null;
    for (let i = 0; i < attempts; i++) {
      if (i) await sleep(400 * 2 ** (i - 1));
      try {
        let tokens = auth ? await o.tokens.get() : null;
        if (auth && !tokens) throw new ApiError(401, 'UNAUTHORIZED', 'Inicia sessão para continuar');
        if (tokens && tokens.accessExpiresAt - Date.now() < 30_000) tokens = (await refresh()) ?? tokens;
        let res = await once(path, r, tokens?.accessToken ?? null);
        if (res.status === 401 && auth) {
          // Outro pedido pode já ter renovado a sessão entretanto: usa o token novo sem renovar de novo.
          const current = await o.tokens.get();
          const t = current && current.accessToken !== tokens?.accessToken ? current : await refresh();
          if (!t) throw new ApiError(401, 'SESSION_EXPIRED', 'A sessão terminou. Inicia sessão novamente.');
          res = await once(path, r, t.accessToken);
        }
        if (res.status === 204 || res.status === 304) {
          r.onResponse?.(res);
          return undefined as T;
        }
        if (!res.ok) throw await toError(res);
        r.onResponse?.(res);
        if (r.raw) return (await res.text()) as T;
        try {
          return (await res.json()) as T;
        } catch {
          throw new ApiError(res.status, 'UNEXPECTED', 'Resposta inesperada do servidor.');
        }
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        lastErr = e;
        if (!e.retryable || e.kind === 'rate') throw e;
      }
    }
    throw lastErr!;
  }

  /**
   * Access token válido para pedidos fora do `request` (ex.: streaming SSE). Renova se estiver a expirar.
   * `stale`: token que acabou de receber 401 — devolve o atual se outro pedido já o renovou, senão renova.
   */
  async function accessToken(stale?: string): Promise<string> {
    const tokens = await o.tokens.get();
    if (!tokens) throw new ApiError(401, 'UNAUTHORIZED', 'Inicia sessão para continuar');
    if (stale !== undefined) {
      if (tokens.accessToken !== stale) return tokens.accessToken;
      const t = await refresh();
      if (!t) throw new ApiError(401, 'SESSION_EXPIRED', 'A sessão terminou. Inicia sessão novamente.');
      return t.accessToken;
    }
    if (tokens.accessExpiresAt - Date.now() < 30_000) return ((await refresh()) ?? tokens).accessToken;
    return tokens.accessToken;
  }

  const currentBaseUrl = () => (typeof o.baseUrl === 'function' ? o.baseUrl() : o.baseUrl);

  return { request, refresh, accessToken, baseUrl: currentBaseUrl };
}

export type Client = ReturnType<typeof createClient>;
