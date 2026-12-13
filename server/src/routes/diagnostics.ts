import type { Router } from '../http/router.ts';
import type { Config } from '../config.ts';
import { ApiError } from '../http/errors.ts';
import { V } from '../http/validate.ts';

/**
 * Diagnóstico técnico anónimo (opt-in no cliente). Não há tabela: regista só uma linha de log
 * estruturado (JSON). Nunca guarda IP nem identificadores — o IP serve apenas para o limite de pedidos.
 */
export function diagnosticsRoutes(router: Router, cfg: Config, log: (line: Record<string, unknown>) => void = (l) => console.log(JSON.stringify(l))) {
  const hits = new Map<string, { n: number; reset: number }>();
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
    log({ level: 'info', kind: 'client_diagnostics', requestId: c.requestId, appVersion, platform, model, events });
    return { status: 204 };
  }, { auth: false });
}
