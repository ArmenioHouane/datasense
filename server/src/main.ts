import { existsSync } from 'node:fs';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { startServer } from './server.ts';

// .env é opcional (em produção as variáveis vêm do ambiente).
if (existsSync('.env')) process.loadEnvFile('.env');
const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const server = await startServer(cfg, db);
console.log(JSON.stringify({ level: 'info', msg: 'DataSense API a correr', port: cfg.port, env: cfg.env, db: cfg.dbPath }));

function shutdown(sig: string) {
  console.log(JSON.stringify({ level: 'info', msg: 'a terminar', sig }));
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
