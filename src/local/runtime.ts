import { openDb } from '../../server/src/db.ts';
import { createLocalServer, localConfig, type LocalFetch } from './localServer.ts';

/** Base de dados da app (expo-sqlite, no armazenamento privado do DataSense). */
export const LOCAL_DB_NAME = 'datasense-local.db';

let handler: LocalFetch | null = null;

/** Abre a base de dados à primeira chamada e responde a pedidos `local://…`. */
export const localFetch: LocalFetch = (input, init) => {
  handler ??= createLocalServer(openDb(LOCAL_DB_NAME), localConfig());
  return handler(input, init);
};
