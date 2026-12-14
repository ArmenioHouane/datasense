import type { Router, SseFn } from '../http/router.ts';
import type { Config } from '../config.ts';
import type { DB } from '../db.ts';
import { ApiError, badRequest } from '../http/errors.ts';
import { V } from '../http/validate.ts';
import { assertSessionActive, verifyAccess } from '../auth.ts';
import { contextText, OPENAI_TOOLS, TOOL_NAMES, toOpenAIMessages, type AssistantMessage, type OpenAIMessage } from '../assistant/prompt.ts';
import { createKiloClient, modelStreams, type LlmClient, type LlmUsage } from '../assistant/kilo.ts';

/**
 * Relay stateless para o Kilo Gateway (OpenAI-compatível), com streaming SSE e cadeia de modelos
 * com fallback. As tools correm no telemóvel: o servidor junta system prompt + definições, chama
 * o modelo e devolve ou a resposta final ou os pedidos de tool. A chave nunca sai daqui.
 * Privacidade: nunca se registam mensagens, respostas nem chaves; só modelo, tokens, ms e estados.
 */

export type { AssistantMessage } from '../assistant/prompt.ts';
type Block = Record<string, unknown>;

const MAX_MESSAGES = 40;
const MAX_TOTAL_BYTES = 60 * 1024;
const MAX_TOOL_RESULT_BYTES = 8 * 1024;
const MAX_BLOCKS_PER_MESSAGE = 50;
const MAX_TOKENS = 2048;
const INSTALL_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

const UNAVAILABLE_MSG = 'O assistente não conseguiu responder agora. Tenta novamente daqui a pouco.';
const DISABLED_MSG = 'O assistente não está disponível neste momento.';
const REFUSAL_TEXT = 'Desculpa, não posso ajudar com esse pedido. Posso ajudar com o teu consumo de dados e pacotes.';
const EMPTY_TEXT = 'Não consegui formular uma resposta. Tenta reformular a pergunta.';

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');

function parseMessages(raw: unknown[]): AssistantMessage[] {
  if (raw.length < 1) throw badRequest('Sem mensagens');
  const out: AssistantMessage[] = [];
  raw.forEach((m, i) => {
    if (!isObj(m) || (m.role !== 'user' && m.role !== 'assistant')) throw badRequest(`messages[${i}]: papel inválido`);
    const role = m.role;
    if (typeof m.content === 'string') {
      if (!m.content.trim()) throw badRequest(`messages[${i}]: conteúdo vazio`);
      out.push({ role, content: m.content });
      return;
    }
    if (!Array.isArray(m.content) || m.content.length < 1 || m.content.length > MAX_BLOCKS_PER_MESSAGE) throw badRequest(`messages[${i}]: conteúdo inválido`);
    for (const b of m.content) {
      const bad = () => badRequest(`messages[${i}]: bloco inválido`);
      if (!isObj(b) || typeof b.type !== 'string') throw bad();
      if (role === 'user') {
        if (b.type === 'text') {
          if (typeof b.text !== 'string' || !b.text.trim()) throw bad();
        } else if (b.type === 'tool_result') {
          if (typeof b.tool_use_id !== 'string' || !b.tool_use_id || typeof b.content !== 'string') throw bad();
          if (bytes(b.content) > MAX_TOOL_RESULT_BYTES) throw badRequest(`messages[${i}]: tool_result demasiado grande (máx. 8 KB)`);
        } else throw bad();
      } else if (b.type === 'text') {
        if (typeof b.text !== 'string') throw bad();
      } else if (b.type === 'thinking') {
        if (typeof b.thinking !== 'string' || typeof b.signature !== 'string') throw bad();
      } else if (b.type === 'redacted_thinking') {
        if (typeof b.data !== 'string') throw bad();
      } else if (b.type === 'tool_use') {
        if (typeof b.id !== 'string' || typeof b.name !== 'string' || !isObj(b.input)) throw bad();
      } else throw bad();
    }
    out.push({ role, content: m.content as Block[] });
  });
  if (out[out.length - 1]!.role !== 'user') throw badRequest('A última mensagem tem de ser do utilizador');
  if (bytes(JSON.stringify(out)) > MAX_TOTAL_BYTES) throw badRequest('Conversa demasiado grande (máx. 60 KB)');
  return out;
}

type Usage = { inputTokens: number; outputTokens: number; cacheReadTokens: number };
type Turn =
  | { kind: 'final'; text: string; usage: Usage; model: string }
  | { kind: 'tool_use'; assistantContent: Block[]; calls: { id: string; name: string; input: Record<string, unknown> }[]; usage: Usage; model: string }
  | { kind: 'error'; status: number; code: string; message: string; delivered: boolean };

export function assistantRoutes(router: Router, cfg: Config, db: DB, log: (line: Record<string, unknown>) => void, injected?: LlmClient) {
  const counters = new Map<string, { day: number; n: number }>();
  let real: LlmClient | undefined;
  const dayOf = () => Math.floor(cfg.now() / 86_400_000);
  const take = (key: string, limit: number): boolean => {
    const day = dayOf();
    const c = counters.get(key);
    if (!c || c.day !== day) {
      if (counters.size > 10_000) for (const [k, v] of counters) if (v.day !== day) counters.delete(k);
      if (limit < 1) return false;
      counters.set(key, { day, n: 1 });
      return true;
    }
    if (c.n >= limit) return false;
    c.n++;
    return true;
  };
  const refund = (key: string) => {
    const c = counters.get(key);
    if (c && c.n > 0) c.n--;
  };

  /** Autenticação manual: utilizador com sessão válida, ou instalação anónima (se ativada). */
  function identify(c: { req: { headers: Record<string, string | string[] | undefined> }; ip: string }): { id: string; keys: { key: string; limit: number }[] } {
    const h = String(c.req.headers.authorization ?? '');
    const install = String(c.req.headers['x-install-id'] ?? '');
    const anonOk = cfg.assistantAnon && INSTALL_ID_RE.test(install);
    let authErr: unknown;
    if (h.startsWith('Bearer ')) {
      try {
        const t = verifyAccess(cfg, h.slice(7));
        assertSessionActive(db, cfg, t.sessionId, t.userId);
        const key = `u:${t.userId}`;
        return { id: key, keys: [{ key, limit: cfg.assistantDailyLimit }] };
      } catch (e) {
        authErr = e;
      }
    }
    if (anonOk) {
      const id = `anon:${install}`;
      return { id, keys: [{ key: id, limit: cfg.assistantDailyLimit }, { key: `ip:${c.ip}`, limit: cfg.assistantAnonIpDailyLimit }, { key: 'global', limit: cfg.assistantGlobalDailyLimit }] };
    }
    throw authErr ?? new ApiError(401, 'UNAUTHORIZED', 'Inicia sessão para continuar');
  }

  router.add('POST', '/v1/assistant', async (c) => {
    const who = identify(c);
    if (!cfg.kiloApiKey && !injected) throw new ApiError(503, 'ASSISTANT_DISABLED', DISABLED_MSG);
    const v = new V(c.body);
    const rawMessages = v.arr('messages', MAX_MESSAGES);
    const ctxObj = v.obj('context', false);
    const wantStream = v.bool('stream') === true;
    v.done();
    const messages = parseMessages(rawMessages!);
    const cv = new V(ctxObj);
    const now = cv.num('now', { min: 0 });
    const timeZone = cv.str('timeZone', { max: 64 });
    const operator = cv.str('operator', { max: 40 });
    cv.done();

    // Quotas (todas ou nenhuma).
    const taken: string[] = [];
    for (const k of who.keys) {
      if (!take(k.key, k.limit)) {
        taken.forEach(refund);
        throw new ApiError(429, 'ASSISTANT_LIMIT', 'Atingiste o limite diário de perguntas ao assistente. Tenta novamente amanhã.');
      }
      taken.push(k.key);
    }
    const refundAll = () => taken.forEach(refund);

    const openai = toOpenAIMessages(messages, contextText({ now: now!, timeZone: timeZone!, operator: operator! }));
    const client = injected ?? (real ??= createKiloClient(cfg));
    const models = cfg.assistantModels;
    const requestId = c.requestId;

    /** Percorre a cadeia de modelos. `emit` é nulo no modo sem streaming (nada é enviado ao cliente a meio). */
    async function runChain(emit: ((event: string, data: unknown) => void) | null, signal: AbortSignal): Promise<Turn> {
      let delivered = false; // já se enviou texto ao cliente
      let saw401 = false;
      for (let mi = 0; mi < models.length; mi++) {
        const model = models[mi]!;
        const isLast = mi === models.length - 1;
        const started = Date.now();
        emit?.('meta', { model });
        let text = '';
        let calls: { id: string; name: string; arguments: string }[] = [];
        let finishReason: string | null = null;
        let usage: LlmUsage | undefined;
        let failure: { status?: number; kind: string } | undefined;
        try {
          for await (const ev of client.chat({ model, messages: openai, tools: OPENAI_TOOLS, maxTokens: MAX_TOKENS, stream: modelStreams(model) }, signal)) {
            if (ev.type === 'text') {
              if (!ev.text) continue;
              text += ev.text;
              if (emit) {
                emit('delta', { text: ev.text });
                delivered = true;
              }
            } else if (ev.type === 'tool_calls') calls = calls.concat(ev.calls);
            else if (ev.type === 'done') {
              finishReason = ev.finishReason;
              usage = ev.usage;
            }
          }
        } catch (e) {
          const status = (e as { status?: unknown })?.status;
          failure = { status: typeof status === 'number' ? status : undefined, kind: String((e as { kind?: unknown })?.kind ?? 'error') };
        }
        const ms = Date.now() - started;

        if (signal.aborted) {
          log({ level: 'info', kind: 'assistant_aborted', requestId, user: who.id, model, ms });
          return { kind: 'error', status: 499, code: 'ASSISTANT_UNAVAILABLE', message: UNAVAILABLE_MSG, delivered };
        }

        // Valida tool_calls (nomes conhecidos e arguments = JSON objeto).
        const parsed: { id: string; name: string; input: Record<string, unknown> }[] = [];
        if (!failure) {
          for (const t of calls) {
            let input: unknown;
            try {
              input = t.arguments.trim() ? JSON.parse(t.arguments) : {};
            } catch {
              input = undefined;
            }
            if (!(TOOL_NAMES as readonly string[]).includes(t.name) || !isObj(input) || !t.id) {
              failure = { kind: 'bad_tool' };
              break;
            }
            parsed.push({ id: t.id, name: t.name, input });
          }
        }
        const refused = finishReason === 'content_filter' || finishReason === 'refusal';
        const empty = !failure && !refused && !text.trim() && !parsed.length;
        if (empty && isLast) {
          // Último modelo sem nada para dizer: ajuda genérica em vez de erro.
        } else if (empty) failure = { kind: 'empty' };

        if (failure) {
          if (failure.status === 401) saw401 = true;
          log({ level: 'error', kind: 'assistant_model_failed', requestId, user: who.id, model, upstreamStatus: failure.status, reason: failure.kind, ms, fallback: !delivered && !isLast });
          if (delivered) return { kind: 'error', status: 502, code: 'ASSISTANT_UNAVAILABLE', message: UNAVAILABLE_MSG, delivered: true };
          continue;
        }

        const u = { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, cacheReadTokens: 0 };
        log({ level: 'info', kind: 'assistant_usage', requestId, user: who.id, model, finishReason, ...u, ms });
        if (refused && !parsed.length) return { kind: 'final', text: text.trim() || REFUSAL_TEXT, usage: u, model };
        if (parsed.length) {
          const assistantContent: Block[] = [...(text.trim() ? [{ type: 'text', text: text.trim() }] : []), ...parsed.map((p) => ({ type: 'tool_use', id: p.id, name: p.name, input: p.input }))];
          return { kind: 'tool_use', assistantContent, calls: parsed, usage: u, model };
        }
        return { kind: 'final', text: text.trim() || EMPTY_TEXT, usage: u, model };
      }
      if (saw401) return { kind: 'error', status: 503, code: 'ASSISTANT_DISABLED', message: DISABLED_MSG, delivered: false };
      return { kind: 'error', status: 502, code: 'ASSISTANT_UNAVAILABLE', message: UNAVAILABLE_MSG, delivered: false };
    }

    const payload = (t: Turn) =>
      t.kind === 'final'
        ? { type: 'final', text: t.text, usage: t.usage, model: t.model }
        : t.kind === 'tool_use'
          ? { type: 'tool_use', assistantContent: t.assistantContent, calls: t.calls, usage: t.usage, model: t.model }
          : null;

    if (!wantStream) {
      const ac = new AbortController();
      c.res?.on('close', () => ac.abort());
      const t = await runChain(null, ac.signal);
      if (t.kind === 'error') {
        refundAll();
        throw new ApiError(t.status === 503 ? 503 : 502, t.code, t.message);
      }
      return { body: payload(t) };
    }

    const sse: SseFn = async (emit, signal) => {
      const t = await runChain(emit, signal).catch((e) => {
        log({ level: 'error', kind: 'assistant_internal', requestId, user: who.id, error: (e as Error).name });
        return { kind: 'error', status: 502, code: 'ASSISTANT_UNAVAILABLE', message: UNAVAILABLE_MSG, delivered: false } as Turn;
      });
      if (t.kind === 'error') {
        if (!t.delivered) refundAll();
        emit('error', { code: t.code, message: t.message });
        return;
      }
      emit(t.kind, payload(t));
    };
    return { sse };
  }, { auth: false });

  /**
   * Ajuda a perceber UMA SMS que o leitor local não entendeu. O telemóvel envia o texto já limpo (sem números, códigos
   * nem nomes) e só por toque do utilizador. Resposta: campos extraídos, que o telemóvel valida e cruza com o catálogo.
   * Sem tools e sem streaming. Nunca se regista o texto nem a resposta.
   */
  router.add('POST', '/v1/sms/assist', async (c) => {
    const who = identify(c);
    if (!cfg.kiloApiKey && !injected) throw new ApiError(503, 'ASSISTANT_DISABLED', DISABLED_MSG);
    const v = new V(c.body);
    const text = v.str('text', { min: 8, max: SMS_ASSIST_MAX_CHARS });
    const operator = v.str('operator', { optional: true, max: 40 });
    v.done();
    const key = `sms:${who.id}`;
    if (!take(key, SMS_ASSIST_DAILY)) throw new ApiError(429, 'ASSISTANT_LIMIT', 'Atingiste o limite diário de pedidos de ajuda. Tenta novamente amanhã.');
    const client = injected ?? (real ??= createKiloClient(cfg));
    const messages: OpenAIMessage[] = [
      { role: 'system', content: SMS_ASSIST_PROMPT },
      { role: 'user', content: `Operadora provável: ${operator ?? 'desconhecida'}\nSMS:\n${text}` },
    ];
    const ac = new AbortController();
    c.res?.on('close', () => ac.abort());
    for (const model of cfg.assistantModels) {
      const started = Date.now();
      let out = '';
      try {
        for await (const ev of client.chat({ model, messages, tools: [], maxTokens: 400, stream: false }, ac.signal)) if (ev.type === 'text') out += ev.text;
      } catch (e) {
        log({ level: 'error', kind: 'sms_assist_model_failed', requestId: c.requestId, model, reason: String((e as { kind?: unknown })?.kind ?? 'error'), ms: Date.now() - started });
        if (ac.signal.aborted) break;
        continue;
      }
      const fields = parseSmsAssist(out);
      if (fields) {
        log({ level: 'info', kind: 'sms_assist_ok', requestId: c.requestId, model, ms: Date.now() - started });
        return { body: fields };
      }
      log({ level: 'error', kind: 'sms_assist_bad_json', requestId: c.requestId, model, ms: Date.now() - started });
    }
    refund(key);
    throw new ApiError(502, 'ASSISTANT_UNAVAILABLE', UNAVAILABLE_MSG);
  }, { auth: false });
}

const SMS_ASSIST_MAX_CHARS = 600;
const SMS_ASSIST_DAILY = 20;

const SMS_ASSIST_PROMPT = `Extrais dados de UMA SMS de uma operadora móvel de Moçambique (Vodacom, Movitel ou Tmcel) sobre pacotes de internet.
O texto já vem sem números de telefone, códigos nem nomes ([número], [código], [nome]). Ignora esses marcadores.
Responde APENAS com um objeto JSON, sem texto antes nem depois, com exatamente estes campos:
{"kind":"activation"|"balance"|"other","packageName":string|null,"volumeMb":number|null,"bonusMb":number|null,"priceMt":number|null,"validityDays":number|null,"validityHours":number|null,"remainingMb":number|null}
Regras:
- kind "activation": a SMS confirma que um pacote foi ativado/comprado/renovado. "balance": informa o saldo de dados que resta. "other": qualquer outra coisa (publicidade, voz, dinheiro, erro).
- Volumes em MB (1 GB = 1024 MB). priceMt em meticais. Validade em dias OU em horas (a outra a null).
- Se um dado não estiver no texto, usa null. Nunca inventes valores nem adivinhes.`;

/** Aceita só o objeto esperado; qualquer resposta fora do formato (ou com texto à volta) é recusada. */
export function parseSmsAssist(raw: string): Record<string, unknown> | null {
  const m = /\{[\s\S]*\}/.exec(raw);
  if (!m) return null;
  let o: unknown;
  try {
    o = JSON.parse(m[0]);
  } catch {
    return null;
  }
  if (!isObj(o)) return null;
  const n = (x: unknown, max: number) => (typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= max ? x : null);
  return {
    kind: o.kind === 'activation' || o.kind === 'balance' ? o.kind : 'other',
    packageName: typeof o.packageName === 'string' && o.packageName.trim() ? o.packageName.trim().slice(0, 60) : null,
    volumeMb: n(o.volumeMb, 2_000_000),
    bonusMb: n(o.bonusMb, 2_000_000),
    priceMt: n(o.priceMt, 100_000),
    validityDays: n(o.validityDays, 400),
    validityHours: n(o.validityHours, 9_600),
    remainingMb: n(o.remainingMb, 2_000_000),
  };
}
