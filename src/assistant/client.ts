import { executeTool, MAX_RESULT_CHARS, parseProposal, parseSettingsProposal, parseSuggestedScreen, TOOL_LABELS, type SettingsProposal, type ToolEnv } from './tools';
import type { AssistantCallbacks, AssistantContext, AssistantMessage, AssistantRequest, AssistantResponse, AssistantUsage, Block } from './types';

export const MAX_TURNS = 8;
/** Teto total generoso (até 5 voltas; alguns modelos respondem de uma vez em ~30 s). A inatividade do stream é tratada em streamAssistant. */
export const DEFAULT_TIMEOUT_MS = 150_000;
export const MAX_SCREENS = 3;
export const MAX_SETTINGS_PROPOSALS = 2;

export type FallbackReason = 'disabled' | 'network' | 'server' | 'timeout' | 'turns' | 'invalid';
export type AssistantResult =
  | {
      kind: 'final';
      text: string;
      usage: AssistantUsage;
      proposal: { packageId: string; activatedAt: number | null } | null;
      turns: number;
      /** true = o stream cortou/falhou depois de já haver texto: `text` é parcial. */
      interrupted?: boolean;
      model?: string;
      /** Ecrãs sugeridos por open_screen (sem repetidos, máx. 2). */
      screens: { screen: string; reason?: string }[];
      /** Propostas de alertas/silêncio (propose_alert / propose_quiet_hours), máx. 2; a UI pede confirmação. */
      settingsProposals: SettingsProposal[];
    }
  | { kind: 'fallback'; reason: FallbackReason }
  | { kind: 'limit'; message: string }
  | { kind: 'cancelled' };

export type RunOptions = {
  /** Chamada ao servidor (normalmente `api.insights.assistant`). */
  call: (req: AssistantRequest, signal: AbortSignal, cb: AssistantCallbacks) => Promise<AssistantResponse>;
  question: string;
  /** Conversa anterior (só texto). */
  history?: AssistantMessage[];
  context: AssistantContext;
  tools: ToolEnv;
  signal?: AbortSignal;
  maxTurns?: number;
  timeoutMs?: number;
  /** Chamado antes de executar cada tool (nome legível para a UI). */
  onTool?: (name: string, label: string) => void;
  /**
   * Texto ACUMULADO da vez atual (streaming). Numa vez que acaba em tools o texto é provisório:
   * a vez seguinte (info.turn maior) substitui-o.
   */
  onText?: (text: string, info: { turn: number }) => void;
};

export const LIMIT_MESSAGE = 'Atingiste o limite de perguntas à IA por agora. Tenta mais tarde.';

/** Disponibilidade do assistente neste ambiente (desligado em testes e com EXPO_PUBLIC_ASSISTANT=0). */
export function assistantEnabled(env: Record<string, string | undefined> = { JEST_WORKER_ID: process.env.JEST_WORKER_ID, NODE_ENV: process.env.NODE_ENV, EXPO_PUBLIC_ASSISTANT: process.env.EXPO_PUBLIC_ASSISTANT }): boolean {
  if (env.JEST_WORKER_ID !== undefined || env.NODE_ENV === 'test') return false;
  return env.EXPO_PUBLIC_ASSISTANT !== '0';
}

function errInfo(e: unknown): { code: string; status: number } {
  if (e && typeof e === 'object') {
    const o = e as { code?: unknown; status?: unknown };
    return { code: typeof o.code === 'string' ? o.code : '', status: typeof o.status === 'number' ? o.status : 0 };
  }
  return { code: '', status: 0 };
}

/** Ciclo agente: pergunta → (tool_use → executa no telemóvel → tool_result)* → final. Nunca lança. */
export async function runAssistant(o: RunOptions): Promise<AssistantResult> {
  const max = o.maxTurns ?? MAX_TURNS;
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, o.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  if (o.signal?.aborted) ctrl.abort();
  o.signal?.addEventListener('abort', onAbort);
  const messages: AssistantMessage[] = [...(o.history ?? []), { role: 'user', content: o.question }];
  let proposal: { packageId: string; activatedAt: number | null } | null = null;
  const screens: { screen: string; reason?: string }[] = [];
  const settingsProposals: SettingsProposal[] = [];
  let model: string | undefined;
  let partial = '';
  let usedTurns = 0;
  try {
    for (let turn = 1; turn <= max; turn++) {
      if (ctrl.signal.aborted) break;
      usedTurns = turn;
      partial = '';
      const cb: AssistantCallbacks = {
        onDelta: (t) => {
          if (!t || ctrl.signal.aborted) return;
          partial += t;
          o.onText?.(partial, { turn });
        },
        onMeta: (m) => { if (typeof m === 'string' && m) model = m; },
      };
      const res = await o.call({ messages, context: o.context }, ctrl.signal, cb);
      if (res && typeof res.model === 'string' && res.model) model = res.model;
      if (res && res.type === 'final') {
        const text = (typeof res.text === 'string' && res.text.trim() ? res.text : partial).trim();
        if (!text) return { kind: 'fallback', reason: 'invalid' };
        return { kind: 'final', text, usage: res.usage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }, proposal, turns: turn, model, screens, settingsProposals };
      }
      partial = '';
      if (!res || res.type !== 'tool_use' || !Array.isArray(res.calls) || res.calls.length === 0 || !Array.isArray(res.assistantContent)) return { kind: 'fallback', reason: 'invalid' };
      // As tools de uma ronda correm em paralelo; a ordem dos resultados é a das chamadas.
      const calls = res.calls;
      const contents = await Promise.all(
        calls.map(async (c) => {
          if (ctrl.signal.aborted) return null;
          o.onTool?.(c.name, TOOL_LABELS[c.name] ?? c.name);
          const content = await executeTool(c.name, c.input, o.tools);
          return content.length > MAX_RESULT_CHARS ? JSON.stringify({ error: 'RESULT_TOO_LARGE' }) : content;
        }),
      );
      if (ctrl.signal.aborted) break;
      const results: Block[] = [];
      calls.forEach((c, i) => {
        const content = contents[i] ?? JSON.stringify({ error: 'CANCELLED' });
        if (c.name === 'propose_register_package' && !proposal) proposal = parseProposal(content);
        if ((c.name === 'propose_alert' || c.name === 'propose_quiet_hours') && settingsProposals.length < MAX_SETTINGS_PROPOSALS) {
          const sp = parseSettingsProposal(content);
          if (sp && !settingsProposals.some((x) => JSON.stringify(x) === JSON.stringify(sp))) settingsProposals.push(sp);
        }
        if (c.name === 'open_screen' && screens.length < MAX_SCREENS) {
          const sc = parseSuggestedScreen(content);
          if (sc && !screens.some((x) => x.screen === sc.screen)) screens.push(sc);
        }
        results.push({ type: 'tool_result', tool_use_id: c.id, content });
      });
      if (ctrl.signal.aborted) break;
      messages.push({ role: 'assistant', content: res.assistantContent }, { role: 'user', content: results });
    }
    if (o.signal?.aborted) return { kind: 'cancelled' };
    return { kind: 'fallback', reason: timedOut ? 'timeout' : 'turns' };
  } catch (e) {
    if (o.signal?.aborted) return { kind: 'cancelled' };
    const { code, status } = errInfo(e);
    // Já havia texto parcial (stream cortado / erro a meio): não o deitar fora.
    const text = partial.trim();
    if (text && code !== 'ASSISTANT_DISABLED' && code !== 'ASSISTANT_LIMIT') {
      return { kind: 'final', text, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }, proposal, turns: usedTurns, interrupted: true, model, screens, settingsProposals };
    }
    if (timedOut) return { kind: 'fallback', reason: 'timeout' };
    if (code === 'ASSISTANT_DISABLED' || status === 503) return { kind: 'fallback', reason: 'disabled' };
    if (code === 'ASSISTANT_LIMIT' || status === 429) return { kind: 'limit', message: LIMIT_MESSAGE };
    if (code === 'NETWORK' || code === 'TIMEOUT' || status === 0) return { kind: 'fallback', reason: code === 'TIMEOUT' ? 'timeout' : 'network' };
    return { kind: 'fallback', reason: 'server' };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
}
