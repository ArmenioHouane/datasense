import { createLlmClient, LlmError, modelStreams, type LlmClient } from '../../server/src/assistant/llm.ts';
import { contextText, OPENAI_TOOLS, TOOL_NAMES, toOpenAIMessages } from '../../server/src/assistant/prompt.ts';
import { parseSmsAssist, SMS_ASSIST_PROMPT } from '../../server/src/assistant/sms.ts';
import { DEFAULT_ASSISTANT_MODELS, DEFAULT_LLM_BASE_URL } from '../../server/src/config.ts';
import { sanitizeSms } from '../sms/sanitize';
import type { UssdChooser } from '../native/ussdFlow';
import type { AssistantCallbacks, AssistantRequest, AssistantResponse } from './types';

/**
 * Chamada directa ao fornecedor de IA, a partir da app (sem relay). Faz o mesmo que o relay: junta o system prompt
 * e as tools, percorre a cadeia de modelos com fallback e devolve `final` ou `tool_use`. O modelo nunca é exposto.
 * AVISO DE SEGURANÇA: a chave fica no APK (EXPO_PUBLIC_*) e pode ser extraída por quem o descompilar
 * (e gasta a tua quota). Serve para desenvolvimento/demonstração. Em produção usa o relay (servidor com
 * LLM_API_KEY; ver rn/assistant.ts, que prefere o relay quando há API URL ou EXPO_PUBLIC_ASSISTANT_URL).
 */

let warned = false;
function warnKeyInApk(): void {
  if (warned) return;
  warned = true;
  console.warn('[ia] AVISO: EXPO_PUBLIC_LLM_API_KEY está embutida na app e pode ser extraída do APK. Em produção usa o relay (servidor) e remove esta chave.');
}

const MAX_TOKENS = 6144;
const UNAVAILABLE = 'O assistente não conseguiu responder agora. Tenta novamente daqui a pouco.';
const EMPTY_TEXT = 'Não consegui formular uma resposta. Tenta reformular a pergunta.';
const REFUSAL_TEXT = 'Desculpa, não posso ajudar com esse pedido. Posso ajudar com o teu consumo de dados e pacotes.';

export const directKey = () => (process.env.EXPO_PUBLIC_LLM_API_KEY ?? '').trim();
const baseUrl = () => (process.env.EXPO_PUBLIC_LLM_BASE_URL ?? '').trim() || DEFAULT_LLM_BASE_URL;
const models = () => {
  const m = (process.env.EXPO_PUBLIC_LLM_MODELS ?? '').split(',').map((x: string) => x.trim()).filter(Boolean);
  return m.length ? m : DEFAULT_ASSISTANT_MODELS;
};

let cached: LlmClient | undefined;
async function llm(): Promise<LlmClient> {
  if (cached) return cached;
  let f: typeof fetch = (i, init) => globalThis.fetch(i, init);
  try {
    f = (await import('expo/fetch')).fetch as unknown as typeof fetch;
  } catch {
    /* sem expo/fetch: usa o global */
  }
  return (cached = createLlmClient({ llmApiKey: directKey(), llmBaseUrl: baseUrl() }, {}, f));
}

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const apiError = (code: string, status: number, message: string) => Object.assign(new Error(message), { code, status });

export async function directAssistantCall(req: AssistantRequest, signal: AbortSignal, cb: AssistantCallbacks = {}): Promise<AssistantResponse> {
  warnKeyInApk();
  const client = await llm();
  const messages = toOpenAIMessages(req.messages as never, contextText(req.context));
  const list = models();
  let delivered = false;
  let saw401 = false;
  for (let mi = 0; mi < list.length; mi++) {
    const model = list[mi]!;
    const isLast = mi === list.length - 1;
    let text = '';
    let calls: { id: string; name: string; arguments: string }[] = [];
    let finishReason: string | null = null;
    let usage: { inputTokens: number; outputTokens: number } | undefined;
    let failure: { status?: number; kind: string } | undefined;
    try {
      for await (const ev of client.chat({ model, messages, tools: OPENAI_TOOLS, maxTokens: MAX_TOKENS, stream: modelStreams(model) }, signal)) {
        if (ev.type === 'text' && ev.text) {
          text += ev.text;
          cb.onDelta?.(ev.text);
          delivered = true;
        } else if (ev.type === 'tool_calls') calls = calls.concat(ev.calls);
        else if (ev.type === 'done') {
          finishReason = ev.finishReason;
          usage = ev.usage;
        }
      }
    } catch (e) {
      if (signal.aborted) throw apiError('ABORTED', 0, 'Cancelado.');
      const status = (e as { status?: unknown })?.status;
      failure = { status: typeof status === 'number' ? status : undefined, kind: e instanceof LlmError ? e.kind : 'error' };
      console.warn('[ia] falhou', model, failure.kind, failure.status ?? '', String((e as { message?: unknown })?.message ?? '').slice(0, 160));
    }
    if (signal.aborted) throw apiError('ABORTED', 0, 'Cancelado.');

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
    if (!failure && !refused && !text.trim() && !parsed.length && !isLast) failure = { kind: 'empty' };
    if (failure) {
      if (failure.status === 401) saw401 = true;
      if (failure.kind === 'empty' || failure.kind === 'bad_tool') console.warn('[ia] resposta inválida', model, failure.kind);
      if (delivered) throw apiError('ASSISTANT_UNAVAILABLE', 502, UNAVAILABLE);
      continue;
    }
    const u = { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0, cacheReadTokens: 0 };
    if (parsed.length) {
      const assistantContent = [...(text.trim() ? [{ type: 'text', text: text.trim() }] : []), ...parsed.map((p) => ({ type: 'tool_use', id: p.id, name: p.name, input: p.input }))];
      return { type: 'tool_use', assistantContent, calls: parsed, usage: u };
    }
    if (refused) return { type: 'final', text: text.trim() || REFUSAL_TEXT, usage: u };
    return { type: 'final', text: text.trim() || EMPTY_TEXT, usage: u };
  }
  throw saw401 ? apiError('ASSISTANT_DISABLED', 503, 'O assistente não está disponível neste momento.') : apiError('ASSISTANT_UNAVAILABLE', 502, UNAVAILABLE);
}

/** Ajuda a perceber uma SMS (sem streaming nem tools). Devolve os campos extraídos. */
export async function directSmsAssist(body: { text: string; operator?: string | null }, signal: AbortSignal): Promise<Record<string, unknown>> {
  const client = await llm();
  const messages = [
    { role: 'system' as const, content: SMS_ASSIST_PROMPT },
    { role: 'user' as const, content: `Operadora provável: ${body.operator ?? 'desconhecida'}\nSMS:\n${body.text}` },
  ];
  for (const model of models()) {
    let out = '';
    try {
      for await (const ev of client.chat({ model, messages, tools: [], maxTokens: 1500, stream: false }, signal)) if (ev.type === 'text') out += ev.text;
    } catch {
      if (signal.aborted) break;
      continue;
    }
    const fields = parseSmsAssist(out);
    if (fields) return fields;
  }
  throw apiError('ASSISTANT_UNAVAILABLE', 502, UNAVAILABLE);
}

const USSD_PROMPT = `Ajudas a navegar um menu USSD de uma operadora móvel de Moçambique (Vodacom, Movitel ou Tmcel), dentro de uma app de consumo de dados.
Recebes o objetivo e o texto do menu atual. Escolhe UMA opção do menu que aproxime do objetivo.
Responde APENAS com um objeto JSON: {"reply":"<número da opção>"} ou {"reply":null} se nenhuma opção serve.
Regras: usa só números de opções que existem no menu. Nunca escolhas «Sim», «Confirmar» nem pagues nada: as confirmações são sempre do utilizador. Nunca inventes.`;

/** Quando nenhum rótulo conhecido serve, pede à IA a opção do menu (texto limpo de números e nomes). */
export const directUssdChooser: UssdChooser | undefined = directKey()
  ? async (ctx) => {
      const goal = `ativar o pacote ${ctx.goal.pkg.name} (${ctx.goal.pkg.priceMzn} MZN, ${ctx.goal.pkg.volumeMb} MB)`;
      const messages = [
        { role: 'system' as const, content: USSD_PROMPT },
        { role: 'user' as const, content: `Operadora: ${ctx.operator}\nObjetivo: ${goal}\nMenu:\n${sanitizeSms(ctx.text)}` },
      ];
      const client = await llm();
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 20_000);
      try {
        for (const model of models()) {
          let out = '';
          try {
            for await (const ev of client.chat({ model, messages, tools: [], maxTokens: 800, stream: false }, ac.signal)) if (ev.type === 'text') out += ev.text;
          } catch {
            if (ac.signal.aborted) break;
            continue;
          }
          const m = /\{[\s\S]*\}/.exec(out);
          if (!m) continue;
          try {
            const o = JSON.parse(m[0]) as { reply?: unknown };
            return typeof o.reply === 'string' || typeof o.reply === 'number' ? String(o.reply) : null;
          } catch {
            continue;
          }
        }
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
  : undefined;
