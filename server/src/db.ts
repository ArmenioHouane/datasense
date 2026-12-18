import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Migrações por ordem. Nunca editar uma migração já publicada — acrescentar outra. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    phone TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT,
    operator TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    settings TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    device TEXT,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    replaced_by TEXT
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE INDEX sessions_family ON sessions(family_id);
  CREATE TABLE login_attempts (
    key TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX login_attempts_key ON login_attempts(key, at);
  CREATE TABLE records (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    package_id TEXT NOT NULL,
    activated_at INTEGER NOT NULL,
    used_gb REAL NOT NULL DEFAULT 0,
    replaced_by TEXT,
    source TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX records_user ON records(user_id, activated_at);
  CREATE TABLE idempotency (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    record_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE readings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    remaining_gb REAL NOT NULL,
    source TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX readings_record ON readings(record_id, at);
  CREATE TABLE usage_hourly (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hour INTEGER NOT NULL,
    package_name TEXT NOT NULL,
    label TEXT NOT NULL,
    fg_bytes INTEGER NOT NULL,
    bg_bytes INTEGER NOT NULL,
    PRIMARY KEY (user_id, hour, package_name)
  );
  `,
  `
  CREATE TABLE feedback (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    app_version TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  `
  -- Consumo por rede: 'mobile' (cartão SIM, conta para o pacote) ou 'wifi' (nunca conta para o pacote).
  -- sim = ranhura do SIM que estava a servir dados nessa hora (0 = desconhecido).
  CREATE TABLE usage_hourly_v2 (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hour INTEGER NOT NULL,
    package_name TEXT NOT NULL,
    net TEXT NOT NULL DEFAULT 'mobile',
    sim INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL,
    fg_bytes INTEGER NOT NULL,
    bg_bytes INTEGER NOT NULL,
    PRIMARY KEY (user_id, hour, package_name, net)
  );
  INSERT INTO usage_hourly_v2 (user_id, hour, package_name, net, sim, label, fg_bytes, bg_bytes)
    SELECT user_id, hour, package_name, 'mobile', 0, label, fg_bytes, bg_bytes FROM usage_hourly;
  DROP TABLE usage_hourly;
  ALTER TABLE usage_hourly_v2 RENAME TO usage_hourly;
  CREATE INDEX usage_user_hour ON usage_hourly(user_id, hour);
  `,
  `
  -- Instantâneo do pacote no momento do registo: o histórico não muda quando o catálogo muda de preço/volume.
  -- (registos antigos ficam NULL e são preenchidos com o catálogo atual na primeira leitura)
  ALTER TABLE records ADD COLUMN price_mzn REAL;
  ALTER TABLE records ADD COLUMN gb_snap REAL;
  `,
  `
  -- Consumo por dia local (fuso do utilizador) e por app: totais/mês/dia sem varrer usage_hourly.
  -- usage_hourly passa a ter retenção de 90 dias; usage_daily de 730 (ver src/usage.ts).
  -- usage_daily_meta guarda o fuso com que as linhas de cada utilizador foram construídas; sem linha (utilizadores
  -- anteriores a esta migração) ou com fuso diferente, o backfill é feito na primeira leitura/escrita a partir de usage_hourly.
  CREATE TABLE usage_daily (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    package_name TEXT NOT NULL,
    net TEXT NOT NULL DEFAULT 'mobile',
    label TEXT NOT NULL,
    fg_bytes INTEGER NOT NULL,
    bg_bytes INTEGER NOT NULL,
    PRIMARY KEY (user_id, day, package_name, net)
  );
  CREATE TABLE usage_daily_meta (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    tz TEXT NOT NULL
  );
  CREATE INDEX usage_hour ON usage_hourly(hour);
  `,
  `
  -- Vários dispositivos na mesma conta: o consumo passa a ser guardado por dispositivo (device_id) e somado nas leituras.
  -- Linhas anteriores ficam com device_id '' (dispositivo desconhecido / versão antiga da app).
  CREATE TABLE usage_hourly_v3 (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hour INTEGER NOT NULL,
    package_name TEXT NOT NULL,
    net TEXT NOT NULL DEFAULT 'mobile',
    device_id TEXT NOT NULL DEFAULT '',
    sim INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL,
    fg_bytes INTEGER NOT NULL,
    bg_bytes INTEGER NOT NULL,
    PRIMARY KEY (user_id, hour, package_name, net, device_id)
  );
  INSERT INTO usage_hourly_v3 (user_id, hour, package_name, net, device_id, sim, label, fg_bytes, bg_bytes)
    SELECT user_id, hour, package_name, net, '', sim, label, fg_bytes, bg_bytes FROM usage_hourly;
  DROP TABLE usage_hourly;
  ALTER TABLE usage_hourly_v3 RENAME TO usage_hourly;
  CREATE INDEX usage_user_hour ON usage_hourly(user_id, hour);
  CREATE INDEX usage_hour ON usage_hourly(hour);
  CREATE TABLE usage_daily_v2 (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    package_name TEXT NOT NULL,
    net TEXT NOT NULL DEFAULT 'mobile',
    device_id TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL,
    fg_bytes INTEGER NOT NULL,
    bg_bytes INTEGER NOT NULL,
    PRIMARY KEY (user_id, day, package_name, net, device_id)
  );
  INSERT INTO usage_daily_v2 (user_id, day, package_name, net, device_id, label, fg_bytes, bg_bytes)
    SELECT user_id, day, package_name, net, '', label, fg_bytes, bg_bytes FROM usage_daily;
  DROP TABLE usage_daily;
  ALTER TABLE usage_daily_v2 RENAME TO usage_daily;
  `,
];

export type DB = DatabaseSync;

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let v = row?.version ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  while (v < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      v++;
      db.prepare('UPDATE schema_version SET version = ?').run(v);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** Executa `fn` numa transaÃ§Ã£o (rollback em caso de erro). */
export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
