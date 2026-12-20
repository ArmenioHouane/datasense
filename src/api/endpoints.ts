import type { Client } from './client.ts';
import type { AssistantRequest, AssistantResponse } from '../assistant/types.ts';
import type {
  Answer, AppsUsage, Catalog, CreateRecordBody, Heatmap, HistoryFilter, Insight, Need, OperatorId, PackageRecord, PlanOption, Reconciliation, RecordList, Session, Settings, Tokens, UsageBucket, UsageDaily, UsageOverview, UsageUploadResult, User,
} from './types.ts';

type RestoreCounts = { received: number; imported: number; skipped: number };

/** Todas as chamadas da app, tipadas. */
export function endpoints(c: Client) {
  const { request } = c;
  return {
    auth: {
      register: (b: { name: string; phone: string; password: string; operator: OperatorId; email?: string; device?: string }) =>
        request<{ user: User; tokens: Tokens }>('/v1/auth/register', { method: 'POST', body: b, auth: false }),
      login: (b: { phone: string; password: string; device?: string }) => request<{ user: User; tokens: Tokens }>('/v1/auth/login', { method: 'POST', body: b, auth: false }),
      logout: () => request<void>('/v1/auth/logout', { method: 'POST' }),
    },
    me: {
      get: () => request<{ user: User; settings: Settings }>('/v1/me'),
      update: (b: { name?: string; email?: string | null; operator?: OperatorId }) => request<{ user: User }>('/v1/me', { method: 'PATCH', body: b }),
      settings: (b: Partial<Omit<Settings, 'alerts'>> & { alerts?: Partial<Settings['alerts']> }) => request<{ settings: Settings }>('/v1/me/settings', { method: 'PUT', body: b }),
      changePassword: (currentPassword: string, newPassword: string) => request<void>('/v1/me/password', { method: 'POST', body: { currentPassword, newPassword } }),
      sessions: () => request<{ sessions: Session[] }>('/v1/me/sessions'),
      revokeSession: (id: string) => request<void>(`/v1/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      deleteData: () => request<void>('/v1/me/data', { method: 'DELETE' }),
      deleteAccount: (password: string) => request<void>('/v1/me', { method: 'DELETE', body: { password } }),
      exportCsv: () => request<string>('/v1/me/export.csv', { raw: true }),
      backup: () => request<Record<string, unknown>>('/v1/me/backup'),
      restore: (backup: Record<string, unknown>) =>
        request<{ records: RestoreCounts; readings: RestoreCounts; usageDaily: RestoreCounts; settingsApplied: boolean }>('/v1/me/restore', { method: 'POST', body: backup }),
      feedback: (kind: 'idea' | 'bug' | 'prices' | 'other', message: string, appVersion: string) => request<{ ok: true }>('/v1/feedback', { method: 'POST', body: { kind, message, appVersion } }),
    },
    catalog: (etag?: string) => request<Catalog | undefined>('/v1/catalog', { auth: false, headers: etag ? { 'if-none-match': etag } : {} }),
    records: {
      list: (status: HistoryFilter = 'all') => request<RecordList>('/v1/records', { query: { status } }),
      get: (id: string) => request<{ record: PackageRecord }>(`/v1/records/${encodeURIComponent(id)}`),
      check: (packageId: string, activatedAt: number) => request<{ conflict: PackageRecord | null; expiresAt: number | null }>('/v1/records/check', { method: 'POST', body: { packageId, activatedAt } }),
      /** Lista com pedido condicional: `data` é null quando o servidor responde 304 (nada mudou desde `etag`). */
      listConditional: async (status: HistoryFilter = 'all', etag?: string | null): Promise<{ data: RecordList | null; etag: string | null }> => {
        let tag: string | null = etag ?? null;
        const data = await request<RecordList | undefined>('/v1/records', { query: { status }, headers: etag ? { 'if-none-match': etag } : {}, onResponse: (res) => void (tag = res.headers?.get?.('etag') ?? null) });
        return { data: data ?? null, etag: tag };
      },
      create: (b: CreateRecordBody, idempotencyKey: string) =>
        request<{ record: PackageRecord; replaced: string[]; idempotent?: boolean }>('/v1/records', { method: 'POST', body: b, idempotencyKey }),
      update: (id: string, activatedAt: number) => request<{ record: PackageRecord }>(`/v1/records/${encodeURIComponent(id)}`, { method: 'PATCH', body: { activatedAt } }),
      remove: (id: string) => request<void>(`/v1/records/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      reading: (id: string, remainingGb: number, source: 'ussd' | 'sms' | 'manual') => request<{ record: PackageRecord }>(`/v1/records/${encodeURIComponent(id)}/readings`, { method: 'POST', body: { remainingGb, source } }),
      reconciliation: (id: string) => request<Reconciliation>(`/v1/records/${encodeURIComponent(id)}/reconciliation`),
    },
    usage: {
      /** `deviceId`: id estável da instalação — vários telemóveis na mesma conta somam-se em vez de se sobrescreverem. */
      upload: (buckets: UsageBucket[], deviceId?: string) => request<UsageUploadResult>('/v1/usage', { method: 'POST', body: deviceId ? { buckets, deviceId } : { buckets }, idempotencyKey: `usage-${buckets[0]?.hour ?? 0}-${buckets.length}` }),
      apps: (from: number, to: number, opts: { net?: 'mobile' | 'wifi' | 'all'; sim?: number } = {}) => request<AppsUsage>('/v1/usage/apps', { query: { from, to, net: opts.net, sim: opts.sim } }),
      overview: (from: number, to: number) => request<UsageOverview>('/v1/usage/overview', { query: { from, to } }),
      daily: (days = 7) => request<UsageDaily>('/v1/usage/daily', { query: { days } }),
      heatmap: (from: number, to: number, opts: { packageName?: string; background?: boolean; net?: 'mobile' | 'wifi' | 'all'; sim?: number } = {}) =>
        request<Heatmap>('/v1/usage/heatmap', { query: { from, to, package: opts.packageName, mode: opts.background ? 'background' : undefined, net: opts.net, sim: opts.sim } }),
    },
    insights: {
      list: () => request<{ insights: Insight[] }>('/v1/insights'),
      ideal: (operator?: OperatorId) => request<{ need: Need | null; options: PlanOption[] }>('/v1/insights/ideal', { query: { operator } }),
      ask: (question: string) => request<Answer>('/v1/ask', { method: 'POST', body: { question } }),
      /** Assistente com tools executadas no telemóvel (stateless). 503 ASSISTANT_DISABLED → usar `ask`. */
      assistant: (b: AssistantRequest, signal?: AbortSignal) => request<AssistantResponse>('/v1/assistant', { method: 'POST', body: b, signal, timeoutMs: 70_000 }),
    },
  };
}

export type Api = ReturnType<typeof endpoints>;
