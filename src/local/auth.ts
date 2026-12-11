/**
 * Substituto de `server/src/auth.ts` para a API que corre dentro da app (o Metro troca um pelo outro).
 * Mantém exatamente a mesma interface; muda só o que depende de `node:crypto`:
 * - palavra-passe: SHA-256 encadeado com sal (a conta vive só neste telemóvel, sem rede);
 * - token de acesso: opaco, sem assinatura (não há ninguém a quem falsificá-lo);
 * - refresh tokens e bloqueio por tentativas: iguais ao servidor.
 */
import type { DB } from '../../server/src/db.ts';
import { tx } from '../../server/src/db.ts';
import type { Config } from '../../server/src/config.ts';
import { tooMany, unauthorized } from '../../server/src/http/errors.ts';
import { randomBytes, randomUUID } from './shims/crypto.ts';
import { sha256Hex } from './sha256.ts';

const ROUNDS = 4000;

function derive(pw: string, salt: string, rounds: number): string {
  let h = sha256Hex(`${salt}:${pw.normalize('NFKC')}`);
  for (let i = 1; i < rounds; i++) h = sha256Hex(`${h}:${salt}`);
  return h;
}

/* ---------------- Palavras-passe ---------------- */

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return ['local', ROUNDS, salt, derive(pw, salt, ROUNDS)].join('$');
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, salt, key] = stored.split('$');
  if (alg !== 'local' || !n || !salt || !key) return false;
  return derive(pw, salt, Number(n)) === key;
}

export async function dummyVerify(pw: string) {
  await hashPassword(pw);
}

/** Palavra-passe: ≥ 8 caracteres, com letras e números (igual ao servidor). */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'A palavra-passe precisa de pelo menos 8 caracteres';
  if (pw.length > 128) return 'Palavra-passe demasiado longa';
  if (!/[A-Za-zÀ-ÿ]/.test(pw) || !/\d/.test(pw)) return 'Usa letras e números na palavra-passe';
  return null;
}

/* ---------------- Tokens de acesso ---------------- */

export function signAccess(cfg: Config, userId: string, sessionId: string): { token: string; expiresAt: number } {
  const exp = cfg.now() + cfg.accessTtl * 1000;
  return { token: `l1.${userId}.${sessionId}.${exp}`, expiresAt: exp };
}

export function verifyAccess(cfg: Config, token: string): { userId: string; sessionId: string } {
  const [v, userId, sessionId, exp] = token.split('.');
  if (v !== 'l1' || !userId || !sessionId || !exp) throw unauthorized();
  if (!(Number(exp) > cfg.now())) throw unauthorized('Sessão expirada', 'TOKEN_EXPIRED');
  return { userId, sessionId };
}

/* ---------------- Sessões e refresh tokens ---------------- */

const sha = (s: string) => sha256Hex(s);

export type Tokens = { accessToken: string; accessExpiresAt: number; refreshToken: string; refreshExpiresAt: number; sessionId: string };

export function createSession(db: DB, cfg: Config, userId: string, device: string | null, familyId: string = randomUUID()): Tokens {
  const id = randomUUID();
  const refresh = randomBytes(32).toString('hex');
  const now = cfg.now();
  const exp = now + cfg.refreshTtl * 1000;
  db.prepare('INSERT INTO sessions (id, user_id, family_id, token_hash, device, created_at, last_used_at, expires_at) VALUES (?,?,?,?,?,?,?,?)').run(id, userId, familyId, sha(refresh), device, now, now, exp);
  const a = signAccess(cfg, userId, id);
  return { accessToken: a.token, accessExpiresAt: a.expiresAt, refreshToken: refresh, refreshExpiresAt: exp, sessionId: id };
}

type SessionRow = { id: string; user_id: string; family_id: string; device: string | null; expires_at: number; revoked_at: number | null; replaced_by: string | null };

export function rotateRefresh(db: DB, cfg: Config, refreshToken: string): Tokens {
  const now = cfg.now();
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
