import type { Router } from '../http/router.ts';
import type { DB } from '../db.ts';
import { tx } from '../db.ts';
import type { Config } from '../config.ts';
import { V } from '../http/validate.ts';
import { randomUUID } from 'node:crypto';
import { badRequest, notFound, unauthorized } from '../http/errors.ts';
import { hashPassword, passwordProblem, revokeOtherSessions, revokeSession, verifyPassword } from '../auth.ts';
import { OPERATOR_IDS, PACKAGES } from '../domain/catalog.ts';
import { publicUser, type UserRow } from './auth.ts';
import { mergeSettings, readSettings } from './settings.ts';
import { loadViews } from './records.ts';

export function getUser(db: DB, id: string): UserRow {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!u) throw unauthorized();
  return u;
}

const csv = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n;]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

export function meRoutes(r: Router, db: DB, cfg: Config) {
  r.add('GET', '/v1/me', (c) => {
    const u = getUser(db, c.userId!);
    return { body: { user: publicUser(u), settings: readSettings(u.settings) } };
  });

  r.add('PATCH', '/v1/me', (c) => {
    const u = getUser(db, c.userId!);
    const v = new V(c.body);
    const name = v.str('name', { optional: true, min: 2, max: 60, msg: 'Indica o teu nome' });
    let email: string | null | undefined;
    if (v.has('email')) {
      const raw = (c.body as Record<string, unknown>).email;
      email = raw === '' || raw === null ? null : v.str('email', { max: 120, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, msg: 'Email inválido' });
    }
    const operator = v.oneOf('operator', OPERATOR_IDS, true);
    v.done();
    db.prepare('UPDATE users SET name = ?, email = ?, operator = ?, updated_at = ? WHERE id = ?').run(name ?? u.name, email === undefined ? u.email : email, operator ?? u.operator, cfg.now(), u.id);
    return { body: { user: publicUser(getUser(db, u.id)) } };
  });

  r.add('PUT', '/v1/me/settings', (c) => {
    const u = getUser(db, c.userId!);
    const next = mergeSettings(readSettings(u.settings), c.body);
    db.prepare('UPDATE users SET settings = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), cfg.now(), u.id);
    return { body: { settings: next } };
  });

  r.add('POST', '/v1/me/password', async (c) => {
    const u = getUser(db, c.userId!);
    const v = new V(c.body);
    const current = v.str('currentPassword', { max: 128 });
    const next = v.str('newPassword', { max: 128 });
    const err = next ? passwordProblem(next) : null;
    if (err) v.error('newPassword', err);
    v.done();
    if (!(await verifyPassword(current!, u.password_hash))) throw badRequest('A palavra-passe atual está incorreta', { currentPassword: 'Incorreta' });
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(await hashPassword(next!), cfg.now(), u.id);
    revokeOtherSessions(db, cfg, u.id, c.sessionId!);
    return { status: 204 };
  });

  r.add('GET', '/v1/me/sessions', (c) => {
    const rows = db.prepare('SELECT id, device, created_at, last_used_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC').all(c.userId!, cfg.now()) as { id: string; device: string | null; created_at: number; last_used_at: number }[];
    return { body: { sessions: rows.map((s) => ({ id: s.id, device: s.device, createdAt: s.created_at, lastUsedAt: s.last_used_at, current: s.id === c.sessionId })) } };
  });

  r.add('DELETE', '/v1/me/sessions/:id', (c) => {
    const s = db.prepare('SELECT user_id FROM sessions WHERE id = ?').get(c.params.id!) as { user_id: string } | undefined;
    if (!s || s.user_id !== c.userId) throw notFound('Sessão não encontrada');
    revokeSession(db, cfg, c.params.id!);
    return { status: 204 };
  });

  /** Apaga histórico, leituras e consumo; mantém a conta e as definições. */
  r.add('DELETE', '/v1/me/data', (c) => {
    tx(db, () => {
      db.prepare('DELETE FROM records WHERE user_id = ?').run(c.userId!);
      db.prepare('DELETE FROM usage_hourly WHERE user_id = ?').run(c.userId!);
      db.prepare('DELETE FROM usage_daily WHERE user_id = ?').run(c.userId!);
      db.prepare('DELETE FROM usage_daily_meta WHERE user_id = ?').run(c.userId!);
      db.prepare('DELETE FROM idempotency WHERE user_id = ?').run(c.userId!);
    });
    return { status: 204 };
  });

  /** Apaga a conta (confirmação com palavra-passe). */
  r.add('DELETE', '/v1/me', async (c) => {
    const u = getUser(db, c.userId!);
    const v = new V(c.body);
    const pw = v.str('password', { max: 128 });
    v.done();
    if (!(await verifyPassword(pw!, u.password_hash))) throw badRequest('Palavra-passe incorreta', { password: 'Incorreta' });
    tx(db, () => {
      db.prepare('DELETE FROM idempotency WHERE user_id = ?').run(u.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    });
    return { status: 204 };
  });

  r.add('POST', '/v1/feedback', (c) => {
    const v = new V(c.body);
    const kind = v.oneOf('kind', ['idea', 'bug', 'prices', 'other'] as const);
    const message = v.str('message', { min: 3, max: 2000, msg: 'Escreve pelo menos 3 caracteres' });
    const appVersion = v.str('appVersion', { optional: true, max: 20 });
    v.done();
    db.prepare('INSERT INTO feedback (id, user_id, kind, message, app_version, created_at) VALUES (?,?,?,?,?,?)').run(randomUUID(), c.userId!, kind!, message!, appVersion ?? null, cfg.now());
    return { status: 201, body: { ok: true } };
  });

  r.add('GET', '/v1/me/export.csv', (c) => {
    const views = loadViews(db, cfg, c.userId!);
    const lines = ['id;pacote;operadora;ativado;expira;estado;preco_mzn;volume_gb;usado_gb;perdido_gb;perdido_mzn;mzn_por_gb'];
    for (const v of views) {
      const p = PACKAGES.get(v.packageId)!;
      lines.push(
        [v.id, p.name, p.operator, new Date(v.activatedAt).toISOString(), v.expiresAt ? new Date(v.expiresAt).toISOString() : '', v.status, v.priceMzn, v.boughtGb.toFixed(3), v.usedGb, v.lostGb, v.lostMzn, v.costPerUsedGb ?? '']
          .map(csv)
          .join(';'),
      );
    }
    return { raw: '\uFEFF' + lines.join('\r\n'), headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="datasense-historico.csv"' } };
  });
}
