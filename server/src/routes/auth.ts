import { randomUUID } from 'node:crypto';
import type { Router } from '../http/router.ts';
import type { DB } from '../db.ts';
import type { Config } from '../config.ts';
import { V, maskPhone, normalizePhone } from '../http/validate.ts';
import { conflict, unauthorized } from '../http/errors.ts';
import { assertNotLocked, clearFailures, createSession, dummyVerify, hashPassword, passwordProblem, recordFailure, revokeSession, rotateRefresh, verifyPassword } from '../auth.ts';
import { OPERATOR_IDS } from '../domain/catalog.ts';
import { DEFAULT_SETTINGS } from './settings.ts';

export type UserRow = { id: string; phone: string; name: string; email: string | null; operator: string; password_hash: string; settings: string; created_at: number; updated_at: number };

export function publicUser(u: UserRow) {
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, phoneMasked: maskPhone(u.phone), operator: u.operator, createdAt: u.created_at };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function authRoutes(r: Router, db: DB, cfg: Config) {
  r.add(
    'POST',
    '/v1/auth/register',
    async (c) => {
      const v = new V(c.body);
      const name = v.str('name', { min: 2, max: 60, msg: 'Indica o teu nome' });
      const rawPhone = v.str('phone', { max: 20 });
      const password = v.str('password', { max: 128 });
      const email = v.str('email', { optional: true, max: 120, pattern: EMAIL, msg: 'Email inválido' });
      const operator = v.oneOf('operator', OPERATOR_IDS);
      const device = v.str('device', { optional: true, max: 80 });
      const phone = rawPhone ? normalizePhone(rawPhone) : null;
      if (rawPhone && !phone) v.error('phone', 'Número inválido (ex.: 84 123 4567)');
      const pwErr = password ? passwordProblem(password) : null;
      if (pwErr) v.error('password', pwErr);
      v.done();
      if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone!)) throw conflict('PHONE_TAKEN', 'Já existe uma conta com este número');
      const id = randomUUID();
      const now = cfg.now();
      db.prepare('INSERT INTO users (id, phone, name, email, operator, password_hash, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(
        id, phone!, name!, email ?? null, operator!, await hashPassword(password!), JSON.stringify(DEFAULT_SETTINGS), now, now,
      );
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
      return { status: 201, body: { user: publicUser(user), tokens: createSession(db, cfg, id, device ?? null) } };
    },
    { auth: false },
  );

  r.add(
    'POST',
    '/v1/auth/login',
    async (c) => {
      const v = new V(c.body);
      const rawPhone = v.str('phone', { max: 20 });
      const password = v.str('password', { max: 128 });
      const device = v.str('device', { optional: true, max: 80 });
      v.done();
      const phone = normalizePhone(rawPhone!);
      const keys = [`ip:${c.ip}:${phone ?? rawPhone}`, `phone:${phone ?? rawPhone}`];
      assertNotLocked(db, cfg, keys);
      const user = phone ? (db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) as UserRow | undefined) : undefined;
      const ok = user ? await verifyPassword(password!, user.password_hash) : (await dummyVerify(password!), false);
      if (!ok) {
        recordFailure(db, cfg, keys);
        throw unauthorized('Número ou palavra-passe incorretos', 'INVALID_CREDENTIALS');
      }
      clearFailures(db, keys);
      return { body: { user: publicUser(user!), tokens: createSession(db, cfg, user!.id, device ?? null) } };
    },
    { auth: false },
  );

  r.add(
    'POST',
    '/v1/auth/refresh',
    (c) => {
      const v = new V(c.body);
      const token = v.str('refreshToken', { max: 200 });
      v.done();
      return { body: { tokens: rotateRefresh(db, cfg, token!) } };
    },
    { auth: false },
  );

  r.add('POST', '/v1/auth/logout', (c) => {
    revokeSession(db, cfg, c.sessionId!);
    return { status: 204 };
  });

}
