import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { DB } from './db.ts';
import { tx } from './db.ts';
import type { Config } from './config.ts';
import { tooMany, unauthorized } from './http/errors.ts';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/* ---------------- Palavras-passe ---------------- */

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, s, k] = stored.split('$');
  if (alg !== 'scrypt' || !n || !s || !k) return false;
  const expected = Buffer.from(k, 'base64');
  const got = await scryptAsync(pw.normalize('NFKC'), Buffer.from(s, 'base64'), expected.length, { ...SCRYPT, N: Number(n) });
  return timingSafeEqual(got, expected);
}

/** Hash fixo para gastar o mesmo tempo quando o utilizador não existe (evita enumeração). */
let dummy: string | null = null;
export async function dummyVerify(pw: string) {
  dummy ??= await hashPassword('dummy-password-for-timing');
  await verifyPassword(pw, dummy);
}

/** Palavra-passe: ≥ 8 caracteres, com letras e números. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'A palavra-passe precisa de pelo menos 8 caracteres';
  if (pw.length > 128) return 'Palavra-passe demasiado longa';
  if (!/[A-Za-zÀ-ÿ]/.test(pw) || !/\d/.test(pw)) return 'Usa letras e números na palavra-passe';
  return null;
}

/* ---------------- Tokens de acesso (HMAC, curtos) ---------------- */

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signAccess(cfg: Config, userId: string, sessionId: string): { token: string; expiresAt: number } {
  const exp = cfg.now() + cfg.accessTtl * 1000;
  const payload = b64u(JSON.stringify({ sub: userId, sid: sessionId, exp }));
  const sig = createHmac('sha256', cfg.authSecret).update('v1.' + payload).digest('base64url');
  return { token: `v1.${payload}.${sig}`, expiresAt: exp };
}

export function verifyAccess(cfg: Config, token: string): { userId: string; sessionId: string } {
  const [v, payload, sig] = token.split('.');
  if (v !== 'v1' || !payload || !sig) throw unauthorized();
  const expected = createHmac('sha256', cfg.authSecret).update('v1.' + payload).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized();
  let data: { sub: string; sid: string; exp: number };
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw unauthorized();
  }
  if (typeof data.exp !== 'number' || data.exp <= cfg.now()) throw unauthorized('Sessão expirada', 'TOKEN_EXPIRED');
  return { userId: data.sub, sessionId: data.sid };
}

/* ---------------- Sessões e refresh tokens ---------------- */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export type Tokens = { accessToken: string; accessExpiresAt: number; refreshToken: string; refreshExpiresAt: number; sessionId: string };

export function createSession(db: DB, cfg: Config, userId: string, device: string | null, familyId: string = randomUUID()): Tokens {
  const id = randomUUID();
  const refresh = randomBytes(32).toString('base64url');
  const now = cfg.now();
  const exp = now + cfg.refreshTtl * 1000;
  db.prepare('INSERT INTO sessions (id, user_id, family_id, token_hash, device, created_at, last_used_at, expires_at) VALUES (?,?,?,?,?,?,?,?)').run(id, userId, familyId, sha(refresh), device, now, now, exp);
  const a = signAccess(cfg, userId, id);
  return { accessToken: a.token, accessExpiresAt: a.expiresAt, refreshToken: refresh, refreshExpiresAt: exp, sessionId: id };
}

type SessionRow = { id: string; user_id: string; family_id: string; device: string | null; expires_at: number; revoked_at: number | null; replaced_by: string | null };

/**
 * Rotação: cada refresh token só pode ser usado uma vez. Reutilizar um token já
 * rodado indica roubo → revoga toda a família de sessões.
 */
export function rotateRefresh(db: DB, cfg: Config, refreshToken: string): Tokens {
  const now = cfg.now();
  // O resultado da transação é decidido lá dentro, mas os erros só são lançados depois do COMMIT:
  // a revogação da família por reutilização tem de ficar gravada.
  const out = tx(db, (): Tokens | 'missing' | 'reused' | 'revoked' | 'expired' => {
    const s = db.prepare('SELECT id, user_id, family_id, device, expires_at, revoked_at, replaced_by FROM sessions WHERE token_hash = ?').get(sha(refreshToken)) as SessionRow | undefined;
    if (!s) return 'missing';
    if (s.revoked_at) {
      if (!s.replaced_by) return 'revoked';
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL').run(now, s.family_id);
      return 'reused';
    }
    if (s.expires_at <= now) return 'expired';
    const next = createSession(db, cfg, s.user_id, s.device, s.family_id);
    db.prepare('UPDATE sessions SET revoked_at = ?, replaced_by = ? WHERE id = ?').run(now, next.sessionId, s.id);
    return next;
  });
  if (out === 'missing') throw unauthorized('Sessão inválida', 'INVALID_REFRESH');
  if (out === 'reused' || out === 'revoked') throw unauthorized('Sessão terminada. Inicia sessão novamente.', 'SESSION_REVOKED');
  if (out === 'expired') throw unauthorized('Sessão expirada. Inicia sessão novamente.', 'SESSION_EXPIRED');
  return out;
}

/** O token de acesso só é válido enquanto a sessão não for revogada (logout imediato). */
export function assertSessionActive(db: DB, cfg: Config, sessionId: string, userId: string) {
  const s = db.prepare('SELECT user_id, revoked_at, expires_at FROM sessions WHERE id = ?').get(sessionId) as { user_id: string; revoked_at: number | null; expires_at: number } | undefined;
  if (!s || s.user_id !== userId || s.revoked_at || s.expires_at <= cfg.now()) throw unauthorized();
  db.prepare('UPDATE sessions SET last_used_at = ? WHERE id = ?').run(cfg.now(), sessionId);
}

export function revokeSession(db: DB, cfg: Config, sessionId: string) {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(cfg.now(), sessionId);
}

export function revokeOtherSessions(db: DB, cfg: Config, userId: string, keepSessionId: string | null) {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id IS NOT ?').run(cfg.now(), userId, keepSessionId);
}

/* ---------------- Limite de tentativas de login ---------------- */

const WINDOW = 15 * 60_000;
const MAX_FAILS = 5;

export function assertNotLocked(db: DB, cfg: Config, keys: string[]) {
  const since = cfg.now() - WINDOW;
  for (const k of keys) {
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?').get(k, since) as { n: number };
    if (n >= MAX_FAILS) throw tooMany('Demasiadas tentativas. Tenta novamente daqui a 15 minutos.');
  }
}

export function recordFailure(db: DB, cfg: Config, keys: string[]) {
  const st = db.prepare('INSERT INTO login_attempts (key, at) VALUES (?, ?)');
  for (const k of keys) st.run(k, cfg.now());
  db.prepare('DELETE FROM login_attempts WHERE at < ?').run(cfg.now() - WINDOW);
}

export function clearFailures(db: DB, keys: string[]) {
  const st = db.prepare('DELETE FROM login_attempts WHERE key = ?');
  for (const k of keys) st.run(k);
}
