import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Config } from './config.ts';
import type { DB } from './db.ts';
import { Router, readJson, type Ctx, type Result } from './http/router.ts';
import { ApiError } from './http/errors.ts';
import { assertSessionActive, verifyAccess } from './auth.ts';
import { authRoutes } from './routes/auth.ts';
import { meRoutes } from './routes/me.ts';
import { recordRoutes } from './routes/records.ts';
import { dataRoutes } from './routes/data.ts';
import { diagnosticsRoutes } from './routes/diagnostics.ts';
import { backupRoutes } from './routes/backup.ts';
import { assistantRoutes } from './routes/assistant.ts';
import type { LlmClient } from './assistant/kilo.ts';

export type Logger = (line: Record<string, unknown>) => void;

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy': 'same-site',
};

/** Limite simples por IP para todos os pedidos (proteção contra abuso; o login tem limite próprio). */
function rateLimiter(max: number, windowMs: number, now: () => number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string) => {
    const t = now();
    const h = hits.get(key);
    if (!h || h.reset <= t) {
      hits.set(key, { n: 1, reset: t + windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
      return true;
    }
    h.n++;
    return h.n <= max;
  };
}

export type AppDeps = { assistantClient?: LlmClient };

export function createApp(cfg: Config, db: DB, log: Logger = (l) => console.log(JSON.stringify(l)), deps: AppDeps = {}) {
  const router = new Router();
  router.add('GET', '/health', () => {
    db.prepare('SELECT 1').get();
    return { body: { ok: true, time: cfg.now() } };
  }, { auth: false });
  authRoutes(router, db, cfg);
  meRoutes(router, db, cfg);
  recordRoutes(router, db, cfg);
  dataRoutes(router, db, cfg);
  diagnosticsRoutes(router, cfg, log);
  backupRoutes(router, db, cfg);
  assistantRoutes(router, cfg, db, log, deps.assistantClient);
  const allow = rateLimiter(cfg.env === 'test' ? 100_000 : 300, 60_000, cfg.now);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const started = Date.now();
    const requestId = randomUUID();
    const url = new URL(req.url ?? '/', 'http://localhost');
    const ip = (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
    const origin = req.headers.origin;
    const headers: Record<string, string> = { ...SECURITY_HEADERS, 'x-request-id': requestId };
    if (origin && cfg.corsOrigins.includes(origin)) {
      Object.assign(headers, { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-headers': 'authorization, content-type, idempotency-key, if-none-match, x-install-id', 'access-control-expose-headers': 'etag, x-request-id', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-max-age': '600' });
    }
    let status = 500;
    let userId: string | undefined;
    try {
      if (req.method === 'OPTIONS') {
        status = 204;
        res.writeHead(204, headers).end();
        return;
      }
      if (!allow(ip)) throw new ApiError(429, 'RATE_LIMITED', 'Demasiados pedidos. Aguarda um momento.');
      // Tolera “/” final (alguns clientes, como o URL do React Native, acrescentam-no).
      const m = router.match(req.method ?? 'GET', url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname);
      if (m === null) throw new ApiError(404, 'NOT_FOUND', 'Rota inexistente');
      if (m === 'method') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não suportado');
      const ctx: Ctx = { req, res, params: m.params, query: url.searchParams, body: undefined, ip, requestId };
      if (m.route.auth) {
        const h = req.headers.authorization ?? '';
        if (!h.startsWith('Bearer ')) throw new ApiError(401, 'UNAUTHORIZED', 'Inicia sessão para continuar');
        const t = verifyAccess(cfg, h.slice(7));
        assertSessionActive(db, cfg, t.sessionId, t.userId);
        ctx.userId = userId = t.userId;
        ctx.sessionId = t.sessionId;
      }
      ctx.body = await readJson(req);
      const out: Result = await m.route.handler(ctx);
      status = out.status ?? 200;
      Object.assign(headers, out.headers);
      if (out.sse) {
        const ac = new AbortController();
        res.on('close', () => ac.abort());
        res.writeHead(status, { ...headers, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
        let lastWrite = Date.now();
        const write = (chunk: string) => {
          if (res.writableEnded || res.destroyed) return;
          lastWrite = Date.now();
          res.write(chunk);
        };
        const emit = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        const ping = setInterval(() => {
          if (Date.now() - lastWrite >= 15_000) write(': ping\n\n');
        }, 5_000);
        try {
          await out.sse(emit, ac.signal);
        } catch (e) {
          log({ level: 'error', requestId, error: (e as Error).stack ?? String(e) });
          emit('error', { code: 'ASSISTANT_UNAVAILABLE', message: 'O assistente não conseguiu responder agora. Tenta novamente daqui a pouco.' });
        } finally {
          clearInterval(ping);
          if (!res.writableEnded) res.end();
        }
      } else if (out.raw !== undefined) {
        res.writeHead(status, headers).end(out.raw);
      } else if (out.body === undefined || status === 204 || status === 304) {
        res.writeHead(status, headers).end();
      } else {
        res.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(out.body));
      }
    } catch (e) {
      const err =
        e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', 'Erro interno. Tenta novamente.');
      status = err.status;
      if (!(e instanceof ApiError)) log({ level: 'error', requestId, error: (e as Error).stack ?? String(e) });
      if (!res.headersSent) {
        res.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: { code: err.code, message: err.message, details: err.details, requestId } }));
      } else res.end();
    } finally {
      if (cfg.env !== 'test') log({ level: 'info', requestId, method: req.method, path: url.pathname, status, ms: Date.now() - started, user: userId });
    }
  }

  return { router, handle };
}

export function startServer(cfg: Config, db: DB, log?: Logger, deps?: AppDeps): Promise<Server> {
  const app = createApp(cfg, db, log, deps);
  const server = createServer((req, res) => void app.handle(req, res));
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  return new Promise((resolve) => server.listen(cfg.port, () => resolve(server)));
}
