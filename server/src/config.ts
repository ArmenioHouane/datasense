import { randomBytes } from 'node:crypto';

export type Config = {
  port: number;
  dbPath: string;
  authSecret: string;
  accessTtl: number;
  refreshTtl: number;
  corsOrigins: string[];
  env: 'production' | 'development' | 'test';
  /** Relógio injetável (testes). */
  now: () => number;
};

function int(v: string | undefined, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const mode = (env.NODE_ENV === 'production' || env.NODE_ENV === 'test' ? env.NODE_ENV : 'development') as Config['env'];
  let secret = env.AUTH_SECRET ?? '';
  if (secret.length < 32) {
    if (mode === 'production') throw new Error('AUTH_SECRET em falta ou curto (mínimo 32 caracteres).');
    // Desenvolvimento/testes: segredo efémero (sessões invalidam ao reiniciar).
    secret = randomBytes(48).toString('base64');
  }
  return {
    port: int(env.PORT, 8080),
    dbPath: env.DB_PATH ?? './data/datasense.db',
    authSecret: secret,
    accessTtl: int(env.ACCESS_TOKEN_TTL, 900),
    refreshTtl: int(env.REFRESH_TOKEN_TTL, 30 * 24 * 3600),
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean),
    env: mode,
    now: () => Date.now(),
    ...overrides,
  };
}
