import type { Config } from '../config.ts';
import type { OpenAIMessage } from './prompt.ts';

/**
 * Cliente do fornecedor de IA (API compatível com OpenAI, `POST /chat/completions`).
 * Traduz o SSE (ou a resposta JSON, nos modelos sem streaming) para `LlmEvent`.
 * Nunca regista conteúdo, corpos de erro nem a chave.
 */

export type LlmUsage = { inputTokens: number; outputTokens: number };
export type LlmToolCall = { id: string; name: string; arguments: string };
export type LlmEvent =
  | { type: 'text'; text: string }
  | { type: 'activity' }
  | { type: 'tool_calls'; calls: LlmToolCall[] }
  | { type: 'done'; finishReason: string | null; usage?: LlmUsage };

export type LlmRequest = { model: string; messages: OpenAIMessage[]; tools: unknown[]; maxTokens: number; stream: boolean };

export interface LlmClient {
  chat(req: LlmRequest, signal: AbortSignal): AsyncIterable<LlmEvent>;
}

/** Falha do upstream; `status` só existe para erros HTTP. */
export class LlmError extends Error {
  readonly status: number | undefined;
  readonly kind: 'http' | 'network' | 'timeout' | 'idle' | 'invalid' | 'aborted';
  constructor(kind: LlmError['kind'], status?: number) {
    super(`llm_${kind}${status ? `_${status}` : ''}`);
    this.kind = kind;
    this.status = status;
  }
}

/** Capacidades por modelo. Ids desconhecidos assumem streaming. */
export const MODEL_CAPS: Record<string, { stream: boolean }> = {
  'deepseek-v4.1-flash:free': { stream: true },
  'muse-ember-1.1:free': { stream: true },
  'mimo-v2.6-flash:free': { stream: true },
};
export const modelStreams = (model: string): boolean => MODEL_CAPS[model]?.stream ?? true;

export type LlmTimeouts = { streamFirstMs: number; plainFirstMs: number; idleMs: number };
const DEFAULT_TIMEOUTS: LlmTimeouts = { streamFirstMs: 15_000, plainFirstMs: 45_000, idleMs: 12_000 };

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/** `fetchImpl`: na app tem de ser o `expo/fetch` (o global do React Native não dá o corpo em stream). */
export function createLlmClient(cfg: Pick<Config, 'llmApiKey' | 'llmBaseUrl'>, timeouts: Partial<LlmTimeouts> = {}, fetchImpl?: typeof fetch): LlmClient {
  const T = { ...DEFAULT_TIMEOUTS, ...timeouts };
  return {
    async *chat(req, signal) {
      const ac = new AbortController();
      let reason: 'timeout' | 'idle' | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = (ms: number, why: 'timeout' | 'idle') => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          reason = why;
          ac.abort();
        }, ms);
      };
      const onAbort = () => ac.abort();
      if (signal.aborted) ac.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
      const fail = (e: unknown): never => {
        if (e instanceof LlmError) throw e;
        if (reason) throw new LlmError(reason);
        if (signal.aborted) throw new LlmError('aborted');
        throw new LlmError('network');
      };

      try {
        arm(req.stream ? T.streamFirstMs : T.plainFirstMs, 'timeout');
        const body = { model: req.model, messages: req.messages, ...(req.tools.length ? { tools: req.tools } : {}), max_tokens: req.maxTokens, stream: req.stream };
        let res: Response;
        try {
          res = await (fetchImpl ?? fetch)(`${cfg.llmBaseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: req.stream ? 'text/event-stream' : 'application/json', authorization: `Bearer ${cfg.llmApiKey}` },
            body: JSON.stringify(body),
            signal: ac.signal,
          });
        } catch (e) {
          return fail(e);
        }
        if (!res.ok) {
          void res.body?.cancel().catch(() => {});
          throw new LlmError('http', res.status);
        }

        if (!req.stream) {
          let json: unknown;
          try {
            json = await res.json();
          } catch (e) {
            if (reason || signal.aborted) return fail(e);
            throw new LlmError('invalid');
          }
          yield* fromCompletion(json);
          return;
        }

        if (!res.body) throw new LlmError('invalid');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const acc = new StreamAccumulator();
        let buf = '';
        let finished = false;
        while (!finished) {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await reader.read();
          } catch (e) {
            return fail(e);
          }
          if (chunk.done) break;
          arm(T.idleMs, 'idle');
          buf += decoder.decode(chunk.value, { stream: true });
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') {
              finished = true;
              break;
            }
            if (!data) continue;
            let json: unknown;
            try {
              json = JSON.parse(data);
            } catch {
              throw new LlmError('invalid');
            }
            yield* acc.push(json);
          }
        }
        if (!finished && buf.startsWith('data:') && buf.slice(5).trim() && buf.slice(5).trim() !== '[DONE]') {
          try {
            yield* acc.push(JSON.parse(buf.slice(5).trim()));
          } catch {
            /* resto truncado: ignora */
          }
        }
        yield* acc.end();
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        ac.abort();
      }
    },
  };
}

function usageOf(u: unknown): LlmUsage | undefined {
  if (!isObj(u)) return undefined;
  const i = Number(u.prompt_tokens ?? u.input_tokens);
  const o = Number(u.completion_tokens ?? u.output_tokens);
  if (!Number.isFinite(i) && !Number.isFinite(o)) return undefined;
  return { inputTokens: Number.isFinite(i) ? i : 0, outputTokens: Number.isFinite(o) ? o : 0 };
}

/** Junta os fragmentos de tool_calls (por índice) e o uso/finish_reason do SSE. */
class StreamAccumulator {
  private calls = new Map<number, { id: string; name: string; args: string }>();
  private finishReason: string | null = null;
  private usage: LlmUsage | undefined;

  *push(json: unknown): Generator<LlmEvent> {
    if (!isObj(json)) return;
    const u = usageOf(json.usage);
    if (u) this.usage = u;
    const choice = Array.isArray(json.choices) ? json.choices[0] : undefined;
    if (!isObj(choice)) return;
    if (typeof choice.finish_reason === 'string') this.finishReason = choice.finish_reason;
    const delta = isObj(choice.delta) ? choice.delta : {};
    if (typeof delta.content === 'string' && delta.content) yield { type: 'text', text: delta.content };
    if ((typeof delta.reasoning_content === 'string' && delta.reasoning_content) || (typeof delta.reasoning === 'string' && delta.reasoning)) yield { type: 'activity' };
    if (Array.isArray(delta.tool_calls)) {
      yield { type: 'activity' };
      for (const tc of delta.tool_calls) {
        if (!isObj(tc)) continue;
        const idx = typeof tc.index === 'number' ? tc.index : 0;
        const cur = this.calls.get(idx) ?? { id: '', name: '', args: '' };
        if (typeof tc.id === 'string' && tc.id) cur.id = tc.id;
        const fn = isObj(tc.function) ? tc.function : {};
        if (typeof fn.name === 'string') cur.name += fn.name;
        if (typeof fn.arguments === 'string') cur.args += fn.arguments;
        this.calls.set(idx, cur);
      }
    }
  }

  *end(): Generator<LlmEvent> {
    const list = [...this.calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c], n) => ({ id: c.id || `call_${n}`, name: c.name, arguments: c.args }));
    if (list.length) yield { type: 'tool_calls', calls: list };
    yield { type: 'done', finishReason: this.finishReason, ...(this.usage ? { usage: this.usage } : {}) };
  }
}

/** Resposta JSON completa (modelos sem streaming) -> eventos. */
function* fromCompletion(json: unknown): Generator<LlmEvent> {
  const choice = isObj(json) && Array.isArray(json.choices) ? json.choices[0] : undefined;
  if (!isObj(choice) || !isObj(choice.message)) throw new LlmError('invalid');
  const msg = choice.message;
  if (typeof msg.content === 'string' && msg.content) yield { type: 'text', text: msg.content };
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
    const calls = msg.tool_calls.filter(isObj).map((tc, n) => {
      const fn = isObj(tc.function) ? tc.function : {};
      return { id: typeof tc.id === 'string' && tc.id ? tc.id : `call_${n}`, name: typeof fn.name === 'string' ? fn.name : '', arguments: typeof fn.arguments === 'string' ? fn.arguments : isObj(fn.arguments) ? JSON.stringify(fn.arguments) : '' };
    });
    if (calls.length) yield { type: 'tool_calls', calls };
  }
  const usage = usageOf((json as Record<string, unknown>).usage);
  yield { type: 'done', finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null, ...(usage ? { usage } : {}) };
}
