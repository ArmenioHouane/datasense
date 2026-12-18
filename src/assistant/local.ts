import type { AssistantMessage } from './types';

/**
 * Lógica local do Perguntar (sem rede): resumo de contexto, sugestões rápidas e conversa persistente.
 * Nunca entram aqui SMS nem saldo/crédito.
 */

export const SUMMARY_MAX = 320;

export type SummaryInput = {
  now: number;
  timeZone: string;
  activeName?: string | null;
  freeGb?: number | null;
  daysLeft?: number | null;
  /** Consumo móvel de hoje em MB (da medição local); null = desconhecido. */
  todayMb?: number | null;
  usageAccess?: boolean | null;
  backgroundActive?: boolean | null;
  lastSyncAt?: number | null;
};

const n1 = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

function hhmm(ts: number, tz: string): string {
  try {
    return new Intl.DateTimeFormat('pt-PT', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(11, 16);
  }
}

/** Resumo compacto (~300 caracteres) do estado da app, para o contexto do assistente. */
export function buildContextSummary(i: SummaryInput): string {
  const parts: string[] = [];
  if (i.activeName) {
    const bits = [`pacote ativo ${String(i.activeName).slice(0, 40)}`];
    if (typeof i.freeGb === 'number' && Number.isFinite(i.freeGb)) bits.push(`${n1(Math.max(0, i.freeGb))} GB livres`);
    if (typeof i.daysLeft === 'number' && Number.isFinite(i.daysLeft)) bits.push(`expira em ${n1(Math.max(0, i.daysLeft))} dias`);
    parts.push(bits.join(', '));
  } else parts.push('sem pacote ativo');
  if (typeof i.todayMb === 'number' && Number.isFinite(i.todayMb)) parts.push(`hoje ${i.todayMb >= 1024 ? `${n1(i.todayMb / 1024)} GB` : `${Math.round(i.todayMb)} MB`} em dados móveis`);
  const med: string[] = [];
  if (i.usageAccess === false) med.push('sem permissão de utilização');
  else if (i.usageAccess === true) med.push('permissão ok');
  if (i.backgroundActive === false) med.push('2.º plano parado');
  else if (i.backgroundActive === true) med.push('2.º plano ativo');
  if (med.length) parts.push(`medição: ${med.join(', ')}`);
  parts.push(i.lastSyncAt ? `última sincronização às ${hhmm(i.lastSyncAt, i.timeZone)}` : 'sem sincronização');
  return `${parts.join('; ')}.`.slice(0, SUMMARY_MAX);
}

export type SuggestionInput = { hasActive: boolean; daysLeft?: number | null; freeGb?: number | null; totalGb?: number | null; hasHistory?: boolean; measurementIssue?: boolean };

/** Sugestões rápidas conforme o estado (máx. 4). */
export function pickSuggestions(i: SuggestionInput): string[] {
  const out: string[] = [];
  const low = i.hasActive && ((typeof i.daysLeft === 'number' && i.daysLeft <= 2) || (typeof i.freeGb === 'number' && typeof i.totalGb === 'number' && i.totalGb > 0 && i.freeGb / i.totalGb <= 0.2));
  if (low) out.push('Quando acaba o meu pacote?');
  else if (i.hasActive) out.push('Vou ter dados até ao fim?');
  else out.push('Que pacote devo comprar?');
  if (i.measurementIssue) out.push('A medição está a funcionar?');
  out.push('App que mais gasta');
  if (i.hasHistory !== false) out.push('Gasto por mês');
  out.push('Gasto mais que antes?', 'Pacotes expirados', 'Quanto para 7 dias?');
  return [...new Set(out)].slice(0, 4);
}

/* ---------------- Conversa persistente ---------------- */

export const ASK_STORE_VERSION = 1;
export const askStoreKey = (userId: string | null | undefined) => `ds.ask.v${ASK_STORE_VERSION}.${userId ?? 'anon'}`;
export const MAX_STORED_MSGS = 50;
export const MAX_STORED_HISTORY = 12;

/** Bolha guardada: só o que o utilizador escreveu e o que o assistente respondeu (sem propostas nem botões). */
export type StoredMsg = { id: string; me: boolean; text: string; ai?: boolean; error?: boolean; calc?: string | null; offlineNote?: string };
export type StoredAsk = { v: number; msgs: StoredMsg[]; history: AssistantMessage[] };

const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : null);

/** Valida e limita o que se lê do armazenamento (dados corrompidos → null). */
export function sanitizeStored(raw: unknown): StoredAsk | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { v?: unknown; msgs?: unknown; history?: unknown };
  if (o.v !== ASK_STORE_VERSION || !Array.isArray(o.msgs)) return null;
  const msgs: StoredMsg[] = [];
  for (const m of o.msgs) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const id = str(r.id, 40);
    const text = str(r.text, 4000);
    if (!id || text === null || typeof r.me !== 'boolean') continue;
    const calc = str(r.calc, 1000);
    const note = str(r.offlineNote, 200);
    msgs.push({ id, me: r.me, text, ...(r.ai === true ? { ai: true } : {}), ...(r.error === true ? { error: true } : {}), ...(calc ? { calc } : {}), ...(note ? { offlineNote: note } : {}) });
  }
  const history: AssistantMessage[] = [];
  if (Array.isArray(o.history)) {
    for (const h of o.history) {
      if (!h || typeof h !== 'object') continue;
      const r = h as { role?: unknown; content?: unknown };
      if ((r.role === 'user' || r.role === 'assistant') && typeof r.content === 'string' && r.content.trim()) history.push({ role: r.role, content: r.content.slice(0, 4000) });
    }
  }
  return { v: ASK_STORE_VERSION, msgs: msgs.slice(-MAX_STORED_MSGS), history: history.slice(-MAX_STORED_HISTORY) };
}

/** Prepara o que se guarda: sem bolhas em curso (a escrever) nem de "tentar novamente". */
export function toStored(msgs: (StoredMsg & { typing?: boolean; retry?: string; id: string })[], history: AssistantMessage[]): StoredAsk {
  const keep = msgs.filter((m) => !m.typing && !m.retry && m.id !== 'w' && m.text.trim());
  return {
    v: ASK_STORE_VERSION,
    msgs: keep.slice(-MAX_STORED_MSGS).map((m) => ({ id: m.id, me: m.me, text: m.text, ...(m.ai ? { ai: true } : {}), ...(m.error ? { error: true } : {}), ...(m.calc ? { calc: m.calc } : {}), ...(m.offlineNote ? { offlineNote: m.offlineNote } : {}) })),
    history: history.filter((h) => typeof h.content === 'string').slice(-MAX_STORED_HISTORY),
  };
}
