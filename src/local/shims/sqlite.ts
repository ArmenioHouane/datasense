import { openDatabaseSync, type SQLiteBindValue, type SQLiteDatabase } from 'expo-sqlite';

/**
 * `node:sqlite` para o telemóvel: o mesmo subconjunto de `DatabaseSync` que o servidor usa
 * (`exec`, `prepare().run/get/all`), sobre o expo-sqlite. O Metro redireciona `node:sqlite`
 * para este ficheiro (ver metro.config.js) quando compila o código do servidor para a app.
 */
const bind = (params: unknown[]): SQLiteBindValue[] =>
  params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as SQLiteBindValue)));

export class DatabaseSync {
  private readonly db: SQLiteDatabase;
  constructor(path: string) {
    this.db = openDatabaseSync(path);
  }
  exec(sql: string): void {
    this.db.execSync(sql);
  }
  prepare(sql: string) {
    const db = this.db;
    return {
      run: (...p: unknown[]) => {
        const r = db.runSync(sql, bind(p));
        return { changes: r.changes, lastInsertRowid: r.lastInsertRowId };
      },
      get: (...p: unknown[]) => db.getFirstSync<Record<string, unknown>>(sql, bind(p)) ?? undefined,
      all: (...p: unknown[]) => db.getAllSync<Record<string, unknown>>(sql, bind(p)),
    };
  }
  close(): void {
    this.db.closeSync();
  }
}
