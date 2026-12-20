import { timingSafeEqual } from 'node:crypto';
import type { Router } from '../http/router.ts';
import type { Config } from '../config.ts';
import { ApiError } from '../http/errors.ts';
import { V } from '../http/validate.ts';

const MAX_RECENT = 200;

function tokenMatches(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Diagnóstico técnico anónimo (opt-in no cliente). Não há tabela: regista uma linha de log
 * estruturado (JSON) e guarda os últimos relatórios em memória para consulta via
 * GET /v1/diagnostics/recent (protegido por DIAGNOSTICS_TOKEN). Nunca guarda IP nem identificadores.
 */
export function diagnosticsRoutes(router: Router, cfg: Config, log: (line: Record<string, unknown>) => void = (l) => console.log(JSON.stringify(l))) {
  const hits = new Map<string, { n: number; reset: number }>();
  const recent: { receivedAt: number; appVersion: string; platform: string; model?: string; events: { area: string; message: string; at: number }[] }[] = [];
  const MAX_PER_HOUR = cfg.env === 'test' ? 1000 : 30;
  const allow = (key: string) => {
    const t = cfg.now();
    const h = hits.get(key);
    if (!h || h.reset <= t) {
      hits.set(key, { n: 1, reset: t + 3_600_000 });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
      return true;
    }
    h.n++;
    return h.n <= MAX_PER_HOUR;
  };

  router.add('POST', '/v1/diagnostics', (c) => {
    if (!allow(c.userId ?? c.ip)) throw new ApiError(429, 'RATE_LIMITED', 'Demasiados relatórios. Tenta mais tarde.');
    const v = new V(c.body);
    const appVersion = v.str('appVersion', { max: 32 });
    const platform = v.str('platform', { max: 32 });
    const model = v.str('model', { max: 64, optional: true });
    const rawEvents = v.arr('events', 20);
    v.done();
    const events: { area: string; message: string; at: number }[] = [];
    for (const e of rawEvents ?? []) {
      const ev = new V(e);
      const area = ev.str('area', { max: 40 });
      const message = ev.str('message', { max: 300 });
      const at = ev.num('at', { int: true, min: 0 });
      ev.done();
      events.push({ area: area!, message: message!, at: at! });
    }
    const entry = { receivedAt: cfg.now(), appVersion: appVersion!, platform: platform!, ...(model ? { model } : {}), events };
    recent.push(entry);
    if (recent.length > MAX_RECENT) recent.shift();
    log({ level: 'info', kind: 'client_diagnostics', requestId: c.requestId, appVersion, platform, model, events });
    return { status: 204 };
  }, { auth: false });

  router.add('GET', '/v1/diagnostics/recent', (c) => {
    const expected = (cfg.diagnosticsToken ?? '').trim();
    if (!expected) throw new ApiError(404, 'NOT_FOUND', 'Rota inexistente');
    const auth = c.req.headers.authorization ?? '';
    const rawHeader = Array.isArray(c.req.headers['x-diagnostics-token']) ? c.req.headers['x-diagnostics-token'][0] : c.req.headers['x-diagnostics-token'];
    const provided = (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : (rawHeader ?? '').trim());
    if (!provided || !tokenMatches(expected, provided)) throw new ApiError(401, 'UNAUTHORIZED', 'Token inválido');
    const rawLimit = Number(c.query.get('limit') ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(MAX_RECENT, Math.max(1, Math.trunc(rawLimit))) : 50;
    return { body: { total: recent.length, reports: recent.slice(-limit).reverse() } };
  }, { auth: false });
}
