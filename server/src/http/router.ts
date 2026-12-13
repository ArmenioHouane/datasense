import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from './errors.ts';

export type Ctx = {
  req: IncomingMessage;
  res: ServerResponse;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  ip: string;
  requestId: string;
  userId?: string;
  sessionId?: string;
};

/** `sse`: resposta em streaming (text/event-stream); o servidor escreve os cabeçalhos e fecha no fim. */
export type SseFn = (emit: (event: string, data: unknown) => void, signal: AbortSignal) => Promise<void>;
export type Result = { status?: number; body?: unknown; headers?: Record<string, string>; raw?: string; sse?: SseFn };
type Handler = (c: Ctx) => Result | Promise<Result>;
type Route = { method: string; re: RegExp; keys: string[]; auth: boolean; handler: Handler };

export class Router {
  readonly routes: Route[] = [];
  add(method: string, path: string, handler: Handler, opts: { auth?: boolean } = {}) {
    const keys: string[] = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), '([^/]+)')) + '$');
    this.routes.push({ method, re, keys, auth: opts.auth ?? true, handler });
  }
  match(method: string, path: string): { route: Route; params: Record<string, string> } | 'method' | null {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)));
      return { route: r, params };
    }
    return pathMatched ? 'method' : null;
  }
}

const MAX_BODY = 256 * 1024;

export function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD') return resolve(undefined);
    const len = Number(req.headers['content-length'] ?? 0);
    if (len > MAX_BODY) return reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Pedido demasiado grande'));
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Pedido demasiado grande'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return resolve(undefined);
      const type = String(req.headers['content-type'] ?? '');
      if (!type.includes('application/json')) return reject(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use Content-Type: application/json'));
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ApiError(400, 'INVALID_JSON', 'JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}
