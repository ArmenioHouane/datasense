import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadConfig, type Config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { startServer } from '../src/server.ts';
import { createLlmClient, LlmError, type LlmClient, type LlmEvent, type LlmRequest } from '../src/assistant/llm.ts';
import { TOOL_NAMES, OPENAI_TOOLS, SYSTEM_PROMPT, contextText } from '../src/assistant/prompt.ts';
import { parseSmsAssist } from '../src/routes/assistant.ts';

const M1 = 'deepseek-v4.1-flash:free';
const M2 = 'muse-ember-1.1:free';

type Step = LlmEvent[] | Error | ((req: LlmRequest, signal: AbortSignal) => AsyncIterable<LlmEvent>);
const httpErr = (status: number) => new LlmError('http', status);
const done = (usage = { inputTokens: 100, outputTokens: 20 }): LlmEvent => ({ type: 'done', finishReason: 'stop', usage });
const say = (text: string): LlmEvent[] => [{ type: 'text', text }, done()];

async function setup(opts: { key?: string; limit?: number; steps?: Step[]; cfg?: Partial<Config>; noClient?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ds-as-'));
  const reqs: LlmRequest[] = [];
  const signals: AbortSignal[] = [];
  const steps = [...(opts.steps ?? [])];
  const client: LlmClient | undefined = opts.noClient
    ? undefined
    : {
        chat(req, signal) {
          reqs.push(req);
          signals.push(signal);
          const s = steps.shift();
          return (async function* () {
            if (!s) throw new Error('sem resposta');
            if (s instanceof Error) throw s;
            if (typeof s === 'function') return yield* s(req, signal);
            yield* s;
          })();
        },
      };
  const cfg = loadConfig(
    { NODE_ENV: 'test', AUTH_SECRET: 'x'.repeat(40), PORT: '0', LLM_API_KEY: opts.key ?? 'kilo-test-secret', ASSISTANT_DAILY_LIMIT: String(opts.limit ?? 30) },
    { port: 0, now: () => new Date('2026-12-10T18:41:00Z').getTime(), ...opts.cfg },
  );
  const db = openDb(join(dir, 't.db'));
  const logs: Record<string, unknown>[] = [];
  const server = await startServer(cfg, db, (l) => logs.push(l), { assistantClient: client });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + '/v1/assistant', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* SSE */ }
    return { status: r.status, text, body: json, headers: r.headers };
  };
  const reg = await (await fetch(base + '/v1/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Teste Um', phone: '841234567', password: 'segura123', operator: 'vodacom', device: 'Pixel' }) })).json() as any;
  const token = reg.tokens.accessToken as string;
  const sse = async (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) => {
    const r = await post({ ...(body as object), stream: true }, headers);
    return { ...r, events: parseSse(r.text) };
  };
  return {
    base, reqs, logs, token, post, sse, signals, steps,
    ask: (body: unknown, headers?: Record<string, string>) => post(body, headers ?? { authorization: `Bearer ${token}` }),
    async close() { await new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }); db.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

function parseSse(text: string): { event: string; data: any }[] {
  return text.split('\n\n').filter((b) => b.startsWith('event:')).map((b) => {
    const [e, d] = b.split('\n');
    return { event: e!.slice(7), data: JSON.parse(d!.slice(6)) };
  });
}

const context = { now: new Date('2026-12-10T18:41:00Z').getTime(), timeZone: 'Africa/Maputo', operator: 'vodacom' };
const q = (content: unknown = 'Quanto gastei esta semana?') => ({ messages: [{ role: 'user', content }], context });
const INSTALL = 'abcd1234-ef56-7890';

test('assistente: sem chave -> 503 ASSISTANT_DISABLED; sem auth -> 401', async () => {
  const t = await setup({ key: '', noClient: true });
  try {
    const r = await t.ask(q());
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, 'ASSISTANT_DISABLED');
    assert.equal((await t.ask(q(), {})).status, 401);
  } finally { await t.close(); }
});

test('assistente: validação do pedido (400)', async () => {
  const t = await setup();
  try {
    const bad: unknown[] = [
      {},
      { messages: [], context },
      { messages: [{ role: 'user', content: 'oi' }] },
      { messages: [{ role: 'system', content: 'oi' }], context },
      { messages: [{ role: 'assistant', content: 'oi' }], context },
      { messages: [{ role: 'user', content: [{ type: 'image', source: {} }] }], context },
      { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x'.repeat(8 * 1024 + 1) }] }], context },
      { messages: Array.from({ length: 41 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'a' })), context },
      { messages: [{ role: 'user', content: 'a'.repeat(201 * 1024) }], context },
      { messages: [{ role: 'user', content: 'oi' }], context: { now: 'x', timeZone: 'Africa/Maputo', operator: 'v' } },
      { ...q(), stream: 'sim' },
    ];
    for (const b of bad) assert.equal((await t.ask(b)).status, 400, JSON.stringify(b).slice(0, 80));
    assert.equal(t.reqs.length, 0);
  } finally { await t.close(); }
});

test('assistente: tools novas e nomes exportados', () => {
  assert.equal(TOOL_NAMES.length, 20);
  assert.equal(OPENAI_TOOLS.length, 20);
  const names = (OPENAI_TOOLS as any[]).map((t) => t.function.name);
  assert.deepEqual(names, [...TOOL_NAMES]);
  const open = (OPENAI_TOOLS as any[]).find((t) => t.function.name === 'open_screen').function.parameters;
  assert.deepEqual(open.properties.screen.enum, ['Packages', 'Usage', 'Insights', 'Behavior', 'Catalog', 'ActivationTime', 'SettingsAlerts', 'SettingsBackground', 'SettingsSim', 'SettingsPrivacy', 'Settings']);
  assert.equal(open.additionalProperties, false);
  assert.equal((OPENAI_TOOLS as any[]).every((t) => t.type === 'function' && t.function.parameters.additionalProperties === false), true);
});

test('assistente: não-stream tool_use -> tool_result -> final, com conversão OpenAI', async () => {
  const t = await setup({ steps: [
    [{ type: 'text', text: 'A ver.' }, { type: 'activity' }, { type: 'tool_calls', calls: [{ id: 'call_0', name: 'get_usage_summary', arguments: '{"days":7}' }] }, done()],
    say('Gastaste cerca de **2 GB** (estimativa).'),
  ] });
  try {
    const r1 = await t.ask(q());
    assert.equal(r1.status, 200);
    assert.equal(r1.body.type, 'tool_use');
    assert.equal('model' in r1.body, false); // o modelo nunca vai para a app
    assert.deepEqual(r1.body.assistantContent, [{ type: 'text', text: 'A ver.' }, { type: 'tool_use', id: 'call_0', name: 'get_usage_summary', input: { days: 7 } }]);
    assert.deepEqual(r1.body.calls, [{ id: 'call_0', name: 'get_usage_summary', input: { days: 7 } }]);
    assert.deepEqual(r1.body.usage, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0 });
    const p = t.reqs[0]!;
    assert.equal(p.model, M1);
    assert.equal(p.maxTokens, 6144);
    assert.equal(p.stream, true);
    assert.equal(p.tools.length, 20);
    assert.equal(p.messages[0]!.role, 'system');
    assert.match((p.messages[0] as any).content, /Contexto da app/);
    assert.deepEqual(p.messages[1], { role: 'user', content: 'Quanto gastei esta semana?' });
    assert.equal(p.messages.length, 2);

    const r2 = await t.ask({
      messages: [
        { role: 'user', content: 'Quanto gastei esta semana?' },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm', signature: 's' }, ...r1.body.assistantContent] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_0', content: '{"gb":2.1}' }] },
      ],
      context,
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.type, 'final');
    assert.match(r2.body.text, /2 GB/);
    const m = t.reqs[1]!.messages;
    assert.deepEqual(m[2], { role: 'assistant', content: 'A ver.', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'get_usage_summary', arguments: '{"days":7}' } }] });
    assert.deepEqual(m[3], { role: 'tool', tool_call_id: 'call_0', content: '{"gb":2.1}' });
    assert.equal(m.length, 4);
    const u = t.logs.find((l) => l.kind === 'assistant_usage')!;
    assert.equal(u.inputTokens, 100);
    assert.ok(!JSON.stringify(t.logs).includes('Quanto gastei') && !JSON.stringify(t.logs).includes('kilo-test-secret'));
  } finally { await t.close(); }
});

test('assistente: tool sem argumentos ("") é aceite como {}', async () => {
  const t = await setup({ steps: [[{ type: 'tool_calls', calls: [{ id: 'c1', name: 'list_packages', arguments: '' }] }, done()]] });
  try {
    const r = await t.ask(q());
    assert.equal(r.body.type, 'tool_use');
    assert.deepEqual(r.body.calls, [{ id: 'c1', name: 'list_packages', input: {} }]);
  } finally { await t.close(); }
});

test('assistente: SSE delta -> final, com cabeçalhos', async () => {
  const t = await setup({ steps: [[{ type: 'activity' }, { type: 'text', text: 'Olá' }, { type: 'text', text: ' mundo' }, done()]] });
  try {
    const r = await t.sse(q());
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(r.headers.get('cache-control'), 'no-cache, no-transform');
    assert.equal(r.headers.get('x-accel-buffering'), 'no');
    assert.deepEqual(r.events.map((e) => e.event), ['delta', 'delta', 'final']);
    assert.equal(r.events[2]!.data.text, 'Olá mundo');
    assert.equal('model' in r.events[2]!.data, false);
  } finally { await t.close(); }
});

test('assistente: SSE termina com tool_use', async () => {
  const t = await setup({ steps: [[{ type: 'tool_calls', calls: [{ id: 'a', name: 'get_insights', arguments: '{}' }] }, done()]] });
  try {
    const r = await t.sse(q());
    assert.deepEqual(r.events.map((e) => e.event), ['tool_use']);
    assert.deepEqual(r.events[0]!.data.calls, [{ id: 'a', name: 'get_insights', input: {} }]);
  } finally { await t.close(); }
});

test('assistente: fallback antes de texto, sem revelar o modelo', async () => {
  const t = await setup({ steps: [httpErr(503), say('Resposta do 2.')] });
  try {
    const r = await t.sse(q());
    assert.deepEqual(r.events.map((e) => e.event), ['delta', 'final']);
    assert.equal(t.reqs[0]!.stream, true);
    assert.equal(t.reqs[1]!.model, M2);
    assert.equal(t.reqs[1]!.stream, true);
    // não-stream também faz fallback
    const t2 = await setup({ steps: [[{ type: 'activity' }], say('ok')] });
    try {
      const r2 = await t2.ask(q());
      assert.equal(r2.body.type, 'final');
      assert.equal('model' in r2.body, false);
    } finally { await t2.close(); }
  } finally { await t.close(); }
});

test('assistente: sem fallback depois de texto -> error terminal, sem reembolso', async () => {
  const t = await setup({ limit: 1, steps: [async function* () { yield { type: 'text', text: 'Parcial' } as LlmEvent; throw new LlmError('idle'); }] });
  try {
    const r = await t.sse(q());
    assert.deepEqual(r.events.map((e) => e.event), ['delta', 'error']);
    assert.equal(r.events[1]!.data.code, 'ASSISTANT_UNAVAILABLE');
    assert.equal(t.reqs.length, 1);
    assert.equal((await t.ask(q())).status, 429);
  } finally { await t.close(); }
});

test('assistente: todos falham -> 502; com 401 -> 503 DISABLED; quota reembolsada', async () => {
  const t = await setup({ limit: 1, steps: [httpErr(429), new LlmError('network'), httpErr(503), httpErr(401), httpErr(402), httpErr(500)] });
  try {
    const r = await t.ask(q());
    assert.equal(r.status, 502);
    assert.equal(r.body.error.code, 'ASSISTANT_UNAVAILABLE');
    const r2 = await t.ask(q());
    assert.equal(r2.status, 503);
    assert.equal(r2.body.error.code, 'ASSISTANT_DISABLED');
    assert.equal(t.reqs.length, 6);
    // stream: evento error
    const t3 = await setup({ steps: [httpErr(401), httpErr(401), httpErr(401)] });
    try {
      const r3 = await t3.sse(q());
      assert.equal(r3.status, 200);
      assert.deepEqual(r3.events.map((e) => e.event), ['error']);
      assert.equal(r3.events.at(-1)!.data.code, 'ASSISTANT_DISABLED');
    } finally { await t3.close(); }
  } finally { await t.close(); }
});

test('assistente: nomes de tools inválidos ou argumentos inválidos -> fallback', async () => {
  const t = await setup({ steps: [
    [{ type: 'tool_calls', calls: [{ id: 'a', name: 'apagar_tudo', arguments: '{}' }] }, done()],
    [{ type: 'tool_calls', calls: [{ id: 'a', name: 'get_usage_summary', arguments: '[1]' }] }, done()],
    [{ type: 'tool_calls', calls: [{ id: 'a', name: 'get_usage_summary', arguments: '{"days":' }] }, done()],
  ] });
  try {
    const r = await t.ask(q());
    assert.equal(r.status, 502);
    assert.equal(t.reqs.length, 3);
  } finally { await t.close(); }
});

test('assistente: refusal/content_filter e resposta vazia -> texto genérico', async () => {
  const t = await setup({ steps: [[{ type: 'done', finishReason: 'content_filter' }]] });
  try {
    const r = await t.ask(q());
    assert.equal(r.body.type, 'final');
    assert.match(r.body.text, /não posso ajudar/i);
  } finally { await t.close(); }
  // vazio em todos os modelos: o último devolve texto genérico
  const t2 = await setup({ steps: [[done()], [done()], [done()]] });
  try {
    const r = await t2.ask(q());
    assert.equal(r.status, 200);
    assert.match(r.body.text, /Não consegui formular/);
  } finally { await t2.close(); }
});

test('assistente: limite diário -> 429 ASSISTANT_LIMIT', async () => {
  const t = await setup({ limit: 2, steps: [say('a'), say('b'), say('c')] });
  try {
    assert.equal((await t.ask(q())).status, 200);
    assert.equal((await t.ask(q())).status, 200);
    const r = await t.ask(q());
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, 'ASSISTANT_LIMIT');
  } finally { await t.close(); }
});

test('assistente: modo anónimo e limites (instalação, IP, global)', async () => {
  const off = await setup({ steps: [say('x')] });
  try {
    assert.equal((await off.ask(q(), { 'x-install-id': INSTALL })).status, 401);
  } finally { await off.close(); }

  const t = await setup({ limit: 2, cfg: { assistantAnon: true, assistantAnonIpDailyLimit: 100, assistantGlobalDailyLimit: 100 }, steps: [say('a'), say('b'), say('c')] });
  try {
    const h = { 'x-install-id': INSTALL };
    assert.equal((await t.ask(q(), h)).status, 200);
    assert.equal((await t.ask(q(), { 'x-install-id': 'curto' })).status, 401);
    assert.equal((await t.ask(q(), { 'x-install-id': 'inválido!!!!!!' })).status, 401);
    assert.equal((await t.ask(q(), h)).status, 200);
    const r = await t.ask(q(), h);
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, 'ASSISTANT_LIMIT');
  } finally { await t.close(); }

  const ip = await setup({ cfg: { assistantAnon: true, assistantAnonIpDailyLimit: 2, assistantGlobalDailyLimit: 100 }, steps: [say('a'), say('b'), say('c')] });
  try {
    assert.equal((await ip.ask(q(), { 'x-install-id': 'install-0001' })).status, 200);
    assert.equal((await ip.ask(q(), { 'x-install-id': 'install-0002' })).status, 200);
    assert.equal((await ip.ask(q(), { 'x-install-id': 'install-0003' })).status, 429);
  } finally { await ip.close(); }

  const gl = await setup({ cfg: { assistantAnon: true, assistantAnonIpDailyLimit: 100, assistantGlobalDailyLimit: 1 }, steps: [say('a'), say('b')] });
  try {
    assert.equal((await gl.ask(q(), { 'x-install-id': 'install-0001' })).status, 200);
    assert.equal((await gl.ask(q(), { 'x-install-id': 'install-0002' })).status, 429);
  } finally { await gl.close(); }

  // utilizador autenticado tem prioridade sobre o anónimo
  const both = await setup({ cfg: { assistantAnon: true }, steps: [say('a')] });
  try {
    assert.equal((await both.ask(q(), { authorization: `Bearer ${both.token}`, 'x-install-id': INSTALL })).status, 200);
  } finally { await both.close(); }
});

test('assistente: x-install-id é permitido em CORS', async () => {
  const t = await setup({ cfg: { corsOrigins: ['http://app.test'] } });
  try {
    const r = await fetch(t.base + '/v1/assistant', { method: 'OPTIONS', headers: { origin: 'http://app.test' } });
    assert.equal(r.status, 204);
    assert.match(r.headers.get('access-control-allow-headers') ?? '', /x-install-id/);
  } finally { await t.close(); }
});

test('assistente: fechar a ligação aborta o pedido upstream', async () => {
  let started!: () => void;
  const ready = new Promise<void>((r) => (started = r));
  const t = await setup({ steps: [async function* (_req: LlmRequest, signal: AbortSignal) {
    started();
    await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
    yield* [] as LlmEvent[];
  }] });
  try {
    const ac = new AbortController();
    const p = fetch(t.base + '/v1/assistant', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.token}` }, body: JSON.stringify({ ...q(), stream: true }), signal: ac.signal }).catch(() => null);
    await ready;
    ac.abort();
    await p;
    for (let i = 0; i < 50 && !t.signals[0]!.aborted; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(t.signals[0]!.aborted, true);
  } finally { await t.close(); }
});

// ---------- cliente Kilo real contra um servidor SSE local ----------

async function fakeKilo(handler: (body: any, headers: Record<string, any>) => { status?: number; sse?: string[]; json?: unknown; delayMs?: number }) {
  const seen: { body: any; headers: Record<string, any> }[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.push({ body, headers: req.headers });
      const out = handler(body, req.headers);
      const send = () => {
        if (out.sse) {
          res.writeHead(out.status ?? 200, { 'content-type': 'text/event-stream' });
          let i = 0;
          const next = () => {
            if (i >= out.sse!.length) {
              res.end();
              return;
            }
            res.write(out.sse![i++]);
            setTimeout(next, 3);
          };
          next();
        } else {
          res.writeHead(out.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(out.json ?? {}));
        }
      };
      out.delayMs ? setTimeout(send, out.delayMs) : send();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  return { url, seen, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
const frame = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const chunk = (delta: unknown, extra: Record<string, unknown> = {}) => frame({ choices: [{ index: 0, delta, finish_reason: null }], ...extra });
async function collect(it: AsyncIterable<LlmEvent>) { const out: LlmEvent[] = []; for await (const e of it) out.push(e); return out; }
const baseReq = (stream: boolean): LlmRequest => ({ model: M1, messages: [{ role: 'user', content: 'oi' }], tools: [], maxTokens: 2048, stream });

test('kilo: SSE com texto em vários chunks, reasoning e usage', async () => {
  const k = await fakeKilo(() => ({ sse: [
    chunk({ reasoning_content: 'a pensar' }),
    chunk({ content: 'Ol' }),
    // chunk partido a meio de uma linha
    'data: {"choices":[{"index":0,"delta":{"content":"á"},"fina', 'l_reason":null}]}\n\n',
    frame({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 7 } }),
    'data: [DONE]\n\n',
  ] }));
  try {
    const c = createLlmClient({ llmApiKey: 'kilo-key-123', llmBaseUrl: k.url });
    const ev = await collect(c.chat(baseReq(true), new AbortController().signal));
    assert.deepEqual(ev, [
      { type: 'activity' },
      { type: 'text', text: 'Ol' },
      { type: 'text', text: 'á' },
      { type: 'done', finishReason: 'stop', usage: { inputTokens: 50, outputTokens: 7 } },
    ]);
    assert.equal(k.seen[0]!.headers.authorization, 'Bearer kilo-key-123');
    assert.equal(k.seen[0]!.body.stream, true);
    assert.equal(k.seen[0]!.body.max_tokens, 2048);
    assert.equal(k.seen[0]!.body.temperature, undefined);
    assert.equal(k.seen[0]!.body.model, M1);
  } finally { await k.close(); }
});

test('kilo: tool_calls fragmentados são juntados; ids em falta ganham call_<n>', async () => {
  const k = await fakeKilo(() => ({ sse: [
    chunk({ tool_calls: [{ index: 0, id: 'abc', function: { name: 'get_usage_', arguments: '' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { name: 'summary', arguments: '{"da' } }] }),
    chunk({ tool_calls: [{ index: 1, function: { name: 'get_insights', arguments: '{}' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: 'ys":7}' } }] }),
    frame({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }),
    'data: [DONE]\n\n',
  ] }));
  try {
    const c = createLlmClient({ llmApiKey: 'k', llmBaseUrl: k.url });
    const ev = (await collect(c.chat(baseReq(true), new AbortController().signal))).filter((e) => e.type !== 'activity');
    assert.deepEqual(ev, [
      { type: 'tool_calls', calls: [{ id: 'abc', name: 'get_usage_summary', arguments: '{"days":7}' }, { id: 'call_1', name: 'get_insights', arguments: '{}' }] },
      { type: 'done', finishReason: 'tool_calls' },
    ]);
  } finally { await k.close(); }
});

test('kilo: sem streaming emite texto inteiro + tool_calls + done; erros HTTP têm status', async () => {
  let n = 0;
  const k = await fakeKilo(() => (++n === 1
    ? { json: { choices: [{ message: { content: 'Tudo.', tool_calls: [{ id: 'x1', type: 'function', function: { name: 'get_insights', arguments: '{}' } }, { type: 'function', function: { name: 'list_packages', arguments: '{}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 9, completion_tokens: 3 } } }
    : { status: 401, json: { error: 'segredo-do-corpo' } }));
  try {
    const c = createLlmClient({ llmApiKey: 'k', llmBaseUrl: k.url });
    const ev = await collect(c.chat(baseReq(false), new AbortController().signal));
    assert.deepEqual(ev, [
      { type: 'text', text: 'Tudo.' },
      { type: 'tool_calls', calls: [{ id: 'x1', name: 'get_insights', arguments: '{}' }, { id: 'call_1', name: 'list_packages', arguments: '{}' }] },
      { type: 'done', finishReason: 'tool_calls', usage: { inputTokens: 9, outputTokens: 3 } },
    ]);
    assert.equal(k.seen[0]!.body.stream, false);
    await assert.rejects(collect(c.chat(baseReq(false), new AbortController().signal)), (e: any) => e instanceof LlmError && e.status === 401 && !e.message.includes('segredo'));
  } finally { await k.close(); }
});

test('kilo: timeout do primeiro chunk e abort externo', async () => {
  const k = await fakeKilo(() => ({ sse: [chunk({ content: 'x' })], delayMs: 400 }));
  try {
    const c = createLlmClient({ llmApiKey: 'k', llmBaseUrl: k.url }, { streamFirstMs: 60 });
    await assert.rejects(collect(c.chat(baseReq(true), new AbortController().signal)), (e: any) => e instanceof LlmError && e.kind === 'timeout');
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    const c2 = createLlmClient({ llmApiKey: 'k', llmBaseUrl: k.url });
    await assert.rejects(collect(c2.chat(baseReq(true), ac.signal)), (e: any) => e instanceof LlmError && e.kind === 'aborted');
  } finally { await k.close(); }
});

test('sms/assist: só aceita o objeto esperado e limpa valores absurdos', () => {
  const ok = parseSmsAssist('Claro! {"kind":"activation","packageName":"Diário 20","volumeMb":680,"bonusMb":null,"priceMt":20,"validityDays":1,"validityHours":null,"remainingMb":null} Espero ter ajudado.');
  assert.deepEqual(ok, { kind: 'activation', packageName: 'Diário 20', volumeMb: 680, bonusMb: null, priceMt: 20, validityDays: 1, validityHours: null, remainingMb: null });
  assert.equal(parseSmsAssist('não sei'), null);
  assert.equal(parseSmsAssist('{isto não é json}'), null);
  const weird = parseSmsAssist('{"kind":"hack","packageName":"  ","volumeMb":-5,"priceMt":"20","validityDays":99999,"remainingMb":1e12}');
  assert.deepEqual(weird, { kind: 'other', packageName: null, volumeMb: null, bonusMb: null, priceMt: null, validityDays: null, validityHours: null, remainingMb: null });
});

test('assistente: tools de custo/alertas e prompt sem saldo nem SMS', () => {
  for (const n of ['get_spending', 'get_app_trend', 'get_measurement_health', 'get_sms_charges', 'propose_alert', 'propose_quiet_hours']) assert.ok((TOOL_NAMES as readonly string[]).includes(n), n);
  assert.match(SYSTEM_PROMPT, /get_spending/);
  assert.match(SYSTEM_PROMPT, /saldo, crédito ou airtime/);
  assert.match(SYSTEM_PROMPT, /NUNCA leias nem comentes mensagens\/SMS/);
});

test('assistente: contextText junta o resumo numa linha e limita-o', () => {
  const base = { now: Date.UTC(2026, 11, 12, 10), timeZone: 'Africa/Maputo', operator: 'vodacom' };
  assert.doesNotMatch(contextText(base), /Resumo/);
  const t = contextText({ ...base, summary: 'Pacote X\nlivres 2 GB' + 'a'.repeat(900) });
  assert.match(t, /Resumo: Pacote X livres 2 GB/);
  assert.ok(!t.includes('\n'));
  assert.ok(t.length < 700);
});
