import { ApiError } from './client.ts';
import { createSseParser } from './sse.ts';
import type { AssistantRequest, AssistantResponse } from '../assistant/types.ts';

/** Eventos já interpretados do stream do assistente. O `error` do servidor vira ApiError (não passa por aqui). */
export type AssistantStreamEvent =
  | { type: 'meta'; model: string }
  | { type: 'delta'; text: string }
  | ({ type: 'tool_use' } & Extract<AssistantResponse, { type: 'tool_use' }>)
  | ({ type: 'final' } & Extract<AssistantResponse, { type: 'final' }>);

export const STREAM_INACTIVITY_MS = 30_000;

export type StreamOptions = {
  /** URL completo de `POST /v1/assistant`. */
  url: string;
  body: AssistantRequest;
  /** Cabeçalhos de autenticação (Bearer ou X-Install-Id). */
  headers: () => Promise<Record<string, string>>;
  /** Cabeçalhos novos depois de um 401 (refresh do token); sem isto o 401 é um erro. */
  retryHeaders?: () => Promise<Record<string, string>>;
  onEvent: (e: AssistantStreamEvent) => void;
  signal?: AbortSignal;
  /** `fetch` com `response.body` em stream (`expo/fetch` no telemóvel). Por omissão, o global. */
  fetchImpl?: typeof fetch;
  /** Timeout por inatividade (sem bytes). Por omissão 30 s. */
  inactivityMs?: number;
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

async function httpError(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* não-JSON */
  }
  const e = isObj(body) && isObj(body.error) ? body.error : null;
  if (e && typeof e.code === 'string' && typeof e.message === 'string') return new ApiError(res.status, e.code, e.message);
  return new ApiError(res.status, 'UNEXPECTED', res.status >= 500 ? 'O serviço está temporariamente indisponível.' : 'Resposta inesperada do servidor.');
}

/** Converte um evento SSE (nome + JSON) num AssistantStreamEvent; null = ignorar; erro do servidor → lança. */
function interpret(name: string, raw: string): AssistantStreamEvent | null {
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(d)) return null;
  switch (name) {
    case 'meta':
      return typeof d.model === 'string' ? { type: 'meta', model: d.model } : null;
    case 'delta':
      return typeof d.text === 'string' && d.text ? { type: 'delta', text: d.text } : null;
    case 'tool_use':
      return { type: 'tool_use', assistantContent: d.assistantContent as never, calls: d.calls as never, usage: d.usage as never, model: typeof d.model === 'string' ? d.model : undefined };
    case 'final':
      return { type: 'final', text: typeof d.text === 'string' ? d.text : '', usage: (d.usage as never) ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }, model: typeof d.model === 'string' ? d.model : undefined };
    case 'error':
      throw new ApiError(502, typeof d.code === 'string' ? d.code : 'ASSISTANT_UNAVAILABLE', typeof d.message === 'string' ? d.message : 'O assistente falhou.');
    default:
      return null;
  }
}

/**
 * Faz o pedido em modo stream e chama `onEvent` por cada evento. Resolve quando chega um evento terminal
 * (`tool_use` ou `final`). Lança ApiError: HTTP/JSON antes do stream, NETWORK, TIMEOUT (inatividade),
 * STREAM_CUT (fim sem evento terminal) ou o `error` enviado pelo servidor. Aborto do `signal` → relança o aborto.
 */
export async function streamAssistant(o: StreamOptions): Promise<void> {
  const f = o.fetchImpl ?? ((i: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(i, init));
  const idle = o.inactivityMs ?? STREAM_INACTIVITY_MS;
  const ctrl = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, idle);
  };
  const onAbort = () => ctrl.abort();
  if (o.signal?.aborted) throw new ApiError(0, 'ABORTED', 'Cancelado.');
  o.signal?.addEventListener('abort', onAbort);
  const wrap = (e: unknown): never => {
    if (e instanceof ApiError) throw e;
    if (o.signal?.aborted) throw new ApiError(0, 'ABORTED', 'Cancelado.');
    if (timedOut) throw new ApiError(0, 'TIMEOUT', 'O assistente deixou de responder. Tenta novamente.');
    throw new ApiError(0, 'NETWORK', 'Sem ligação à internet. Verifica a rede e tenta novamente.');
  };
  const send = async (headers: Record<string, string>) =>
    f(o.url, { method: 'POST', headers: { accept: 'text/event-stream', 'content-type': 'application/json', ...headers }, body: JSON.stringify({ ...o.body, stream: true }), signal: ctrl.signal });

  try {
    arm();
    let res: Response;
    try {
      res = await send(await o.headers());
      if (res.status === 401 && o.retryHeaders) res = await send(await o.retryHeaders());
    } catch (e) {
      return wrap(e);
    }
    if (!res.ok) throw await httpError(res);

    let terminal = false;
    const handle = (e: AssistantStreamEvent) => {
      if (e.type === 'tool_use' || e.type === 'final') terminal = true;
      o.onEvent(e);
    };

    // Servidor sem suporte a stream (resposta JSON simples): trata como um único evento terminal.
    if ((res.headers.get('content-type') ?? '').includes('application/json')) {
      let j: unknown;
      try {
        j = await res.json();
      } catch (e) {
        return wrap(e);
      }
      if (isObj(j) && (j.type === 'final' || j.type === 'tool_use')) {
        const ev = interpret(j.type, JSON.stringify(j));
        if (ev) handle(ev);
      }
      if (!terminal) throw new ApiError(res.status, 'UNEXPECTED', 'Resposta inesperada do servidor.');
      return;
    }

    if (!res.body) throw new ApiError(res.status, 'NO_STREAM', 'O telemóvel não suporta respostas em stream.');
    const parser = createSseParser((ev) => {
      if (terminal) return;
      const e = interpret(ev.event, ev.data);
      if (e) handle(e);
    });
    const reader = res.body.getReader();
    try {
      for (;;) {
        arm();
        const { done, value } = await reader.read();
        if (done) break;
        arm();
        parser.push(value);
        if (terminal) break;
      }
    } catch (e) {
      return wrap(e);
    } finally {
      reader.cancel().catch(() => undefined);
    }
    parser.end();
    if (!terminal) throw new ApiError(0, 'STREAM_CUT', 'A resposta foi interrompida.');
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
    ctrl.abort();
  }
}
