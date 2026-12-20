import { randomBytes } from 'node:crypto';

export type Config = {
  port: number;
  dbPath: string;
  authSecret: string;
  accessTtl: number;
  refreshTtl: number;
  corsOrigins: string[];
  /** Chave do fornecedor de IA (só no servidor, nunca vai para a app). Vazia = assistente desativado. */
  llmApiKey: string;
  llmBaseUrl: string;
  /** Cadeia de modelos, por ordem de preferência (fallback para o seguinte). */
  assistantModels: string[];
  assistantDailyLimit: number;
  /** Aceita pedidos anónimos (por instalação, cabeçalho X-Install-Id). */
  assistantAnon: boolean;
  assistantAnonIpDailyLimit: number;
  assistantGlobalDailyLimit: number;
  /** Token opcional para ler GET /v1/diagnostics/recent (vazio = desativado). */
  diagnosticsToken?: string;
  env: 'production' | 'development' | 'test';
  /** Relógio injetável (testes). */
  now: () => number;
};

export const DEFAULT_LLM_BASE_URL = 'https://tokenharbor.ai/v1';
/**
 * Cadeia por omissão (gratuitos, só como fallback). Configura-a com ASSISTANT_MODELS (separados por vírgulas).
 * O PRIMEIRO deve ser um modelo com bom tool-calling (segue o schema, chama várias tools em paralelo e não
 * inventa números): é ele que responde quase sempre. Os seguintes só entram se o anterior falhar ou esgotar
 * os tempos (ver DEFAULT_TIMEOUTS em assistant/llm.ts: 15 s até ao 1.º byte, 12 s de inatividade).
 */
export const DEFAULT_ASSISTANT_MODELS = ['deepseek-v4.1-flash:free', 'muse-ember-1.1:free', 'mimo-v2.6-flash:free'];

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
    llmApiKey: (env.LLM_API_KEY ?? '').trim(),
    llmBaseUrl: (env.LLM_BASE_URL ?? '').trim() || DEFAULT_LLM_BASE_URL,
    assistantModels: models.length ? models : DEFAULT_ASSISTANT_MODELS,
    assistantDailyLimit: int(env.ASSISTANT_DAILY_LIMIT, 300),
    assistantAnon: env.ASSISTANT_ANON === '1' || env.ASSISTANT_ANON === 'true',
    assistantAnonIpDailyLimit: int(env.ASSISTANT_ANON_IP_DAILY_LIMIT, 600),
    assistantGlobalDailyLimit: int(env.ASSISTANT_GLOBAL_DAILY_LIMIT, 50000),
    diagnosticsToken: (env.DIAGNOSTICS_TOKEN ?? '').trim(),
    env: mode,
    now: () => Date.now(),
    ...overrides,
  };
}
