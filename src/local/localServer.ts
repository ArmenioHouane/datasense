/**
 * A API do DataSense a correr **dentro da app**: as mesmas rotas, validações e regras do servidor
 * (`server/src`), com os dados num SQLite no telemóvel. Responde a pedidos `local://…` como um `fetch`,
 * por isso o cliente, as stores e a fila offline funcionam sem alterações — e sem rede.
 */
import type { DB } from '../../server/src/db.ts';
import type { Config } from '../../server/src/config.ts';
import { Router, type Ctx, type Result } from '../../server/src/http/router.ts';
import { ApiError } from '../../server/src/http/errors.ts';
import { assertSessionActive, verifyAccess } from '../../server/src/auth.ts';
import { authRoutes } from '../../server/src/routes/auth.ts';
import { meRoutes } from '../../server/src/routes/me.ts';
import { recordRoutes } from '../../server/src/routes/records.ts';
import { dataRoutes } from '../../server/src/routes/data.ts';
import { diagnosticsRoutes } from '../../server/src/routes/diagnostics.ts';

export function localConfig(now: () => number = () => Date.now()): Config {
  return {
    port: 0,
    dbPath: 'datasense-local.db',
    authSecret: 'local-device',
    accessTtl: 7 * 24 * 3600,
    refreshTtl: 3650 * 24 * 3600,
    corsOrigins: [],
    env: 'development',
    kiloApiKey: '',
    kiloBaseUrl: '',
    assistantModels: [],
    assistantDailyLimit: 0,
    assistantAnon: false,
    assistantAnonIpDailyLimit: 0,
    assistantGlobalDailyLimit: 0,
    now,
  };
}

/** `URLSearchParams` mínimo (o do React Native não implementa `get`). */
function parseQuery(qs: string): URLSearchParams {
  const m = new Map<string, string[]>();
  for (const part of qs.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const dec = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
    const k = dec(i < 0 ? part : part.slice(0, i));
    const v = i < 0 ? '' : dec(part.slice(i + 1));
    m.set(k, [...(m.get(k) ?? []), v]);
  }
  return { get: (k: string) => m.get(k)?.[0] ?? null, getAll: (k: string) => m.get(k) ?? [], has: (k: string) => m.has(k) } as unknown as URLSearchParams;
}

function lowerHeaders(h: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  if (typeof (h as Headers).forEach === 'function' && !Array.isArray(h)) (h as Headers).forEach((v, k) => (out[k.toLowerCase()] = v));
  else if (Array.isArray(h)) for (const [k, v] of h as [string, string][]) out[k.toLowerCase()] = v;
  else for (const [k, v] of Object.entries(h as Record<string, string>)) out[k.toLowerCase()] = v;
  return out;
}

export type LocalFetch = (input: string, init?: { method?: string; headers?: unknown; body?: unknown }) => Promise<Response>;

export function createLocalServer(db: DB, cfg: Config): LocalFetch {
  const router = new Router();
  router.add('GET', '/health', () => ({ body: { ok: true, time: cfg.now() } }), { auth: false });
  authRoutes(router, db, cfg);
  meRoutes(router, db, cfg);
  recordRoutes(router, db, cfg);
  dataRoutes(router, db, cfg);
  diagnosticsRoutes(router, cfg, () => undefined); // sem registo: na app o diagnóstico nunca sai do dispositivo

  const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });

  return async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const rest = input.replace(/^[a-z]+:\/\/[^/?#]*/i, '');
    const qi = rest.indexOf('?');
    let path = qi < 0 ? rest : rest.slice(0, qi);
    if (path.length > 1) path = path.replace(/\/+$/, '');
    const headers = lowerHeaders(init?.headers);
    try {
      const m = router.match(method, path || '/');
      if (m === null) throw new ApiError(404, 'NOT_FOUND', 'Rota inexistente');
      if (m === 'method') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não suportado');
      let body: unknown;
      if (typeof init?.body === 'string' && init.body) {
        try {
          body = JSON.parse(init.body);
        } catch {
          throw new ApiError(400, 'VALIDATION', 'Corpo do pedido inválido');
        }
      }
      const ctx: Ctx = {
        req: { headers } as unknown as Ctx['req'],
        res: undefined as unknown as Ctx['res'],
        params: m.params,
        query: parseQuery(qi < 0 ? '' : rest.slice(qi + 1)),
        body,
        ip: '127.0.0.1',
        requestId: 'local',
      };
      if (m.route.auth) {
        const h = headers.authorization ?? '';
        if (!h.startsWith('Bearer ')) throw new ApiError(401, 'UNAUTHORIZED', 'Inicia sessão para continuar');
        const t = verifyAccess(cfg, h.slice(7));
        assertSessionActive(db, cfg, t.sessionId, t.userId);
        ctx.userId = t.userId;
        ctx.sessionId = t.sessionId;
      }
      const out: Result = await m.route.handler(ctx);
      const status = out.status ?? 200;
      // Streaming SSE não é suportado no servidor local (o assistente está desligado aqui).
      if (out.sse) return json(501, { error: { code: 'NOT_IMPLEMENTED', message: 'Streaming indisponível em modo local.', requestId: 'local' } });
      if (out.raw !== undefined) return new Response(out.raw, { status, headers: out.headers });
      if (out.body === undefined || status === 204 || status === 304) return new Response(null, { status, headers: out.headers });
      return json(status, out.body, out.headers);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Erro interno. Tenta novamente.');
      if (!(e instanceof ApiError)) console.warn('[local-api]', (e as Error).stack ?? String(e));
      return json(err.status, { error: { code: err.code, message: err.message, details: err.details, requestId: 'local' } });
    }
  };
}
