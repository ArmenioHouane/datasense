import { randomBytes } from 'node:crypto';

export type Config = {
  port: number;
  dbPath: string;
  authSecret: string;
  accessTtl: number;
  refreshTtl: number;
  corsOrigins: string[];
  /** Chave do Kilo Gateway (só no servidor; JWT que expira em ~30 dias). Vazia = assistente desativado. */
  kiloApiKey: string;
  kiloBaseUrl: string;
  /** Cadeia de modelos, por ordem de preferência (fallback para o seguinte). */
  assistantModels: string[];
  assistantDailyLimit: number;
  /** Aceita pedidos anónimos (por instalação, cabeçalho X-Install-Id). */
  assistantAnon: boolean;
  assistantAnonIpDailyLimit: number;
  assistantGlobalDailyLimit: number;
  env: 'production' | 'development' | 'test';
  /** Relógio injetável (testes). */
  now: () => number;
};

export const DEFAULT_KILO_BASE_URL = 'https://ai-gateway.kilo.ai/api/v1';
export const DEFAULT_ASSISTANT_MODELS = ['meta/muse-ember-1.1:free', 'nvidia/nemotron-3.5-super-vl:free', 'kilo-auto/free'];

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
  const models = (env.ASSISTANT_MODELS ?? '').split(',').map((m: string) => m.trim()).filter(Boolean);
  return {
    port: int(env.PORT, 8080),
    dbPath: env.DB_PATH ?? './data/datasense.db',
    authSecret: secret,
    accessTtl: int(env.ACCESS_TOKEN_TTL, 900),
    refreshTtl: int(env.REFRESH_TOKEN_TTL, 30 * 24 * 3600),
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean),
    kiloApiKey: (env.KILO_API_KEY ?? '').trim(),
    kiloBaseUrl: (env.KILO_BASE_URL ?? '').trim() || DEFAULT_KILO_BASE_URL,
    assistantModels: models.length ? models : DEFAULT_ASSISTANT_MODELS,
    assistantDailyLimit: int(env.ASSISTANT_DAILY_LIMIT, 30),
    assistantAnon: env.ASSISTANT_ANON === '1' || env.ASSISTANT_ANON === 'true',
    assistantAnonIpDailyLimit: int(env.ASSISTANT_ANON_IP_DAILY_LIMIT, 60),
    assistantGlobalDailyLimit: int(env.ASSISTANT_GLOBAL_DAILY_LIMIT, 2000),
    env: mode,
    now: () => Date.now(),
    ...overrides,
  };
}
