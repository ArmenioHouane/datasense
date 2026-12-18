import type { Router } from '../http/router.ts';
import type { DB } from '../db.ts';
import { tx } from '../db.ts';
import type { Config } from '../config.ts';
import { V } from '../http/validate.ts';
import { ApiError, badRequest } from '../http/errors.ts';
import { PACKAGES } from '../domain/catalog.ts';
import { DEFAULT_SETTINGS, mergeSettings, readSettings } from './settings.ts';
import { loadRows } from './records.ts';
import { getUser } from './me.ts';
import { ensureDaily } from '../usage.ts';

/**
 * Cópia de segurança (JSON) e restauro do histórico.
 * - Exporta apenas dados do utilizador: sem hashes, tokens, telefone, nome ou email.
 * - O restauro é aditivo e idempotente: nunca apaga nem altera dados existentes; ignora o que já existe.
 *   Os ids importados são derivados do id do utilizador (a chave primária é global), por isso restaurar a mesma
 *   cópia duas vezes — na mesma conta ou noutra — não duplica nada.
 */
const MAX_RECORDS = 1500;
const MAX_READINGS = 3000;
const MAX_DAILY = 1500;
const MAX_JSON_BYTES = 240 * 1024; // abaixo do limite de corpo do servidor (256 KiB)
const MIN_TS = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Row = Record<string, unknown>;

function item<T>(list: string, i: number, raw: unknown, allowed: string[], fn: (v: V) => T): T {
  try {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('Tem de ser um objeto');
    const extra = Object.keys(raw as object).find((k) => !allowed.includes(k));
    if (extra) throw badRequest(`Campo desconhecido: ${extra}`);
    return fn(new V(raw));
  } catch (e) {
    if (e instanceof ApiError && e.status === 400) throw badRequest(`${list}[${i}]: ${e.message}`, { [list]: `${i}: ${e.message}` });
    throw e;
  }
}

export function backupRoutes(r: Router, db: DB, cfg: Config) {
  r.add('GET', '/v1/me/backup', (c) => {
    const userId = c.userId!;
    const user = getUser(db, userId);
    const settings = readSettings(user.settings);
    const records = loadRows(db, cfg, userId)
      .rows.slice(-MAX_RECORDS)
      .map((x) => ({ id: x.id, package_id: x.package_id, activated_at: x.activated_at, source: x.source, replaced_by: x.replaced_by ?? null, price_mzn: x.price_mzn ?? null, gb_snap: x.gb_snap ?? null, used_gb: x.used_gb, created_at: (x as unknown as { created_at: number }).created_at }));
    const live = new Set(records.map((x) => x.id));
    const readings = (db.prepare('SELECT id, record_id, remaining_gb, source, at FROM readings WHERE user_id = ? ORDER BY at DESC LIMIT ?').all(userId, MAX_READINGS) as Row[])
      .filter((x) => live.has(x.record_id as string))
      .reverse();
    ensureDaily(db, userId, settings.timeZone);
    let usage = (db.prepare('SELECT day, package_name, net, MAX(label) AS label, SUM(fg_bytes) AS fg_bytes, SUM(bg_bytes) AS bg_bytes FROM usage_daily WHERE user_id = ? GROUP BY day, package_name, net ORDER BY day DESC, package_name LIMIT ?').all(userId, MAX_DAILY) as Row[]).reverse();
    const build = () => ({ version: 1, exportedAt: cfg.now(), app: 'datasense', records, readings, settings, usage_daily: usage });
    let json = JSON.stringify(build());
    // Mantém o ficheiro restaurável (cabe no limite do pedido): descarta os dias mais antigos.
    while (json.length > MAX_JSON_BYTES && usage.length > 0) {
      usage = usage.slice(Math.ceil(usage.length / 4));
      json = JSON.stringify(build());
    }
    return { body: JSON.parse(json) };
  });

  r.add('POST', '/v1/me/restore', (c) => {
    const userId = c.userId!;
    const now = cfg.now();
    const maxTs = now + DAY_MS;
    const top = new V(c.body);
    const version = top.num('version', { int: true, min: 1, max: 1 });
    top.num('exportedAt', { optional: true, min: 0 });
    top.str('app', { optional: true, max: 40 });
    const recs = top.arr('records', MAX_RECORDS);
    const reads = top.arr('readings', MAX_READINGS);
    const days = top.arr('usage_daily', MAX_DAILY);
    const settingsIn = top.obj('settings');
    top.done();
    if (version !== 1) throw badRequest('Versão da cópia não suportada');
    const ts = (v: V, f: string) => {
      const n = v.num(f, { int: true, min: MIN_TS, max: maxTs });
      return n;
    };

    const seen = new Set<string>();
    const records = recs!.map((raw, i) =>
      item('records', i, raw, ['id', 'package_id', 'activated_at', 'source', 'replaced_by', 'price_mzn', 'gb_snap', 'used_gb', 'created_at'], (v) => {
        const id = v.str('id', { pattern: ID, msg: 'Id inválido' });
        const packageId = v.str('package_id', { max: 40 });
        const activatedAt = ts(v, 'activated_at');
        const source = v.oneOf('source', ['catalog', 'sms', 'share', 'renew', 'onboarding'] as const);
        const raw2 = raw as Row;
        const replacedBy = raw2.replaced_by == null ? null : v.str('replaced_by', { pattern: ID, msg: 'Id inválido' });
        const price = raw2.price_mzn == null ? null : v.num('price_mzn', { min: 0, max: 100_000 });
        const gb = raw2.gb_snap == null ? null : v.num('gb_snap', { min: 0, max: 1000 });
        const used = v.num('used_gb', { optional: true, min: 0, max: 1000 }) ?? 0;
        const createdAt = raw2.created_at == null ? activatedAt : ts(v, 'created_at');
        v.done();
        if (!PACKAGES.has(packageId!)) throw badRequest('Pacote inexistente no catálogo', { package_id: 'Pacote inexistente no catálogo' });
        if (seen.has(id!)) throw badRequest('Id repetido');
        seen.add(id!);
        return { id: id!, packageId: packageId!, activatedAt: activatedAt!, source: source!, replacedBy: replacedBy ?? null, price: price ?? null, gb: gb ?? null, used, createdAt: createdAt! };
      }),
    );
    const seenR = new Set<string>();
    const readings = reads!.map((raw, i) =>
      item('readings', i, raw, ['id', 'record_id', 'remaining_gb', 'source', 'at'], (v) => {
        const id = v.str('id', { pattern: ID, msg: 'Id inválido' });
        const recordId = v.str('record_id', { pattern: ID, msg: 'Id inválido' });
        const remaining = v.num('remaining_gb', { min: 0, max: 1000 });
        const source = v.oneOf('source', ['ussd', 'sms', 'manual'] as const);
        const at = ts(v, 'at');
        v.done();
        if (!seen.has(recordId!)) throw badRequest('Leitura sem o registo correspondente na cópia', { record_id: 'Registo desconhecido' });
        if (seenR.has(id!)) throw badRequest('Id repetido');
        seenR.add(id!);
        return { id: id!, recordId: recordId!, remaining: remaining!, source: source!, at: at! };
      }),
    );
    const seenD = new Set<string>();
    const daily = days!.map((raw, i) =>
      item('usage_daily', i, raw, ['day', 'package_name', 'net', 'label', 'fg_bytes', 'bg_bytes'], (v) => {
        const day = v.str('day', { pattern: DAY, msg: 'Dia inválido (AAAA-MM-DD)' });
        const pkg = v.str('package_name', { max: 200 });
        const net = v.oneOf('net', ['mobile', 'wifi'] as const);
        const label = v.str('label', { max: 100 });
        const fg = v.num('fg_bytes', { int: true, min: 0, max: 1e13 });
        const bg = v.num('bg_bytes', { int: true, min: 0, max: 1e13 });
        v.done();
        const t = Date.parse(`${day}T12:00:00Z`);
        if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== day || t < MIN_TS - DAY_MS || t > maxTs + DAY_MS) throw badRequest('Dia fora do intervalo plausível', { day: 'Data implausível' });
        const k = `${day}|${pkg}|${net}`;
        if (seenD.has(k)) throw badRequest('Linha repetida');
        seenD.add(k);
        return { day: day!, pkg: pkg!, net: net!, label: label!, fg: fg!, bg: bg! };
      }),
    );
    let nextSettings: ReturnType<typeof mergeSettings> | null = null;
    if (settingsIn) nextSettings = mergeSettings(DEFAULT_SETTINGS, settingsIn);

    const mine = (id: string) => `r~${userId}~${id}`;
    const result = tx(db, () => {
      const final = new Map<string, string>();
      const ownedRecord = db.prepare('SELECT id FROM records WHERE id = ? AND user_id = ?');
      const insRecord = db.prepare('INSERT OR IGNORE INTO records (id, user_id, package_id, activated_at, used_gb, replaced_by, source, created_at, updated_at, price_mzn, gb_snap) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
      for (const x of records) final.set(x.id, ownedRecord.get(x.id, userId) ? x.id : mine(x.id));
      let recIn = 0;
      for (const x of records) {
        if (final.get(x.id) === x.id) continue;
        const rep = x.replacedBy ? (final.get(x.replacedBy) ?? null) : null;
        recIn += Number(insRecord.run(final.get(x.id)!, userId, x.packageId, x.activatedAt, x.used, rep, x.source, x.createdAt, now, x.price, x.gb).changes);
      }
      const ownedReading = db.prepare('SELECT 1 AS x FROM readings WHERE id IN (?, ?) AND user_id = ?');
      const insReading = db.prepare('INSERT OR IGNORE INTO readings (id, user_id, record_id, remaining_gb, source, at) VALUES (?,?,?,?,?,?)');
      let readIn = 0;
      for (const x of readings) {
        const id = `d~${userId}~${x.id}`;
        if (ownedReading.get(x.id, id, userId)) continue;
        readIn += Number(insReading.run(id, userId, final.get(x.recordId)!, x.remaining, x.source, x.at).changes);
      }
      // Consumo diário: só dias que ainda não existem (não mexe em usage_daily_meta; o backfill normal só refaz o intervalo com horas).
      const insDay = db.prepare('INSERT INTO usage_daily (user_id, day, package_name, net, device_id, label, fg_bytes, bg_bytes) SELECT ?,?,?,?,\'\',?,?,? WHERE NOT EXISTS (SELECT 1 FROM usage_daily WHERE user_id = ? AND day = ? AND package_name = ? AND net = ?)');
      let dayIn = 0;
      for (const x of daily) dayIn += Number(insDay.run(userId, x.day, x.pkg, x.net, x.label, x.fg, x.bg, userId, x.day, x.pkg, x.net).changes);
      // Definições: só se a conta ainda tiver as predefinidas (nunca substitui escolhas existentes).
      let settingsApplied = false;
      if (nextSettings) {
        const cur = readSettings(getUser(db, userId).settings);
        if (JSON.stringify(cur) === JSON.stringify(DEFAULT_SETTINGS)) {
          db.prepare('UPDATE users SET settings = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(nextSettings), now, userId);
          settingsApplied = true;
        }
      }
      return {
        records: { received: records.length, imported: recIn, skipped: records.length - recIn },
        readings: { received: readings.length, imported: readIn, skipped: readings.length - readIn },
        usageDaily: { received: daily.length, imported: dayIn, skipped: daily.length - dayIn },
        settingsApplied,
      };
    });
    return { body: result };
  });
}
