import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadConfig, type Config } from '../src/config.ts';
import { openDb, type DB } from '../src/db.ts';
import { startServer } from '../src/server.ts';

export type Api = {
  base: string;
  cfg: Config;
  db: DB;
  dbPath: string;
  clock: { t: number };
  call: (method: string, path: string, opts?: { token?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string }) => Promise<{ status: number; body: any; headers: Headers; text: string }>;
  close: () => Promise<void>;
};

/** Servidor real numa porta aleatória, com relógio controlável. */
export async function start(opts: { dbPath?: string; secret?: string; t?: number; diagnosticsToken?: string } = {}): Promise<Api> {
  const dir = opts.dbPath ? null : mkdtempSync(join(tmpdir(), 'ds-'));
  const dbPath = opts.dbPath ?? join(dir!, 'test.db');
  const clock = { t: opts.t ?? new Date('2026-12-10T18:41:00Z').getTime() };
  const cfg = loadConfig({ NODE_ENV: 'test', AUTH_SECRET: opts.secret ?? 'x'.repeat(40), ACCESS_TOKEN_TTL: '900', PORT: '0', DIAGNOSTICS_TOKEN: opts.diagnosticsToken ?? '' }, { now: () => clock.t, port: 0 });
  const db = openDb(dbPath);
  const server: Server = await startServer(cfg, db, () => undefined);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base, cfg, db, dbPath, clock,
    async call(method, path, o = {}) {
      const headers: Record<string, string> = { ...(o.headers ?? {}) };
      if (o.token) headers.authorization = `Bearer ${o.token}`;
      let body: string | undefined = o.rawBody;
      if (o.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(o.body);
      }
      const r = await fetch(base + path, { method, headers, body });
      const text = await r.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        /* csv */
      }
      return { status: r.status, body: json, headers: r.headers, text };
    },
    async close() {
      await new Promise<void>((res) => server.close(() => res()));
      db.close();
      if (dir) rmSync(dir, { recursive: true, force: true });
    },
  };
}

export const H = 3_600_000;
export const D = 24 * H;

export async function register(api: Api, phone = '841234567', extra: Record<string, unknown> = {}) {
  const r = await api.call('POST', '/v1/auth/register', { body: { name: 'Armenio Houane', phone, password: 'segura123', operator: 'vodacom', device: 'Pixel 9', ...extra } });
  if (r.status !== 201) throw new Error(`register ${r.status} ${r.text}`);
  return { token: r.body.tokens.accessToken as string, refresh: r.body.tokens.refreshToken as string, user: r.body.user };
}
