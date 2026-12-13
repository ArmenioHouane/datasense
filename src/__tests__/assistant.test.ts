import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeTool, fit, MAX_RESULT_CHARS, parseProposal, parseSuggestedScreen, TOOL_LABELS, type ToolApi, type ToolEnv } from '../assistant/tools';
import { assistantEnabled, runAssistant, MAX_TURNS, LIMIT_MESSAGE } from '../assistant/client';
import type { AssistantCallbacks, AssistantRequest, AssistantResponse } from '../assistant/types';
import { createSseParser, type SseEvent } from '../api/sse';
import { streamAssistant, type AssistantStreamEvent } from '../api/assistantStream';
import { ApiError } from '../api/client';
import { getInstallId, isValidInstallId, newInstallId } from '../assistant/installId';

const NOW = Date.UTC(2026, 11, 12, 10, 0, 0);
const rec = (i: number, status = 'expired') => ({ id: 'r' + i, packageId: 'v-semanal200', activatedAt: NOW - i * 86_400_000, usedGb: 1.23456, source: 'catalog', replacedBy: null, createdAt: 0, updatedAt: 0, expiresAt: NOW + 1000, status, freeGb: 0.55555, lostGb: 0, lostMzn: 0.4, costPerUsedGb: null });

function fakeApi(over: Partial<Record<string, unknown>> = {}): ToolApi {
  const api = {
    records: { list: async () => ({ records: [rec(3), rec(1, 'active'), rec(2)] }) },
    usage: {
      apps: async () => ({ totalGb: 5.4321, backgroundGb: 1.111, apps: Array.from({ length: 30 }, (_, i) => ({ packageName: 'p' + i, label: 'App' + i, fgGb: 0, bgGb: 0.01234, gb: 1 / (i + 1), share: 0.123456, deltaPct: i % 2 ? null : 12.34 })) }),
      overview: async () => ({ mobile: { gb: 7, backgroundGb: 1, lastHour: null }, wifi: { gb: 3, backgroundGb: 0, lastHour: null }, sims: [] }),
      heatmap: async () => ({ timeZone: 'Africa/Maputo', mb: [], peak: { day: 2, hour: 20, mb: 300.4 }, hourTotals: Array.from({ length: 24 }, (_, h) => h * 10.4) }),
    },
    insights: { ideal: async () => ({ need: { dailyGb: 0.3333, weeklyGb: 2.3333, monthlyGb: 10, basis: 'device', samples: 9 }, options: Array.from({ length: 8 }, (_, i) => ({ packageId: 'p' + i, name: 'Plano ' + i, topUp: null, monthlyCost: 100.4 + i, monthlyWasteGb: 0.123, costPerUsedGb: 12.345, tag: 'ok', savingsVsCurrent: null })) }) },
    ...over,
  };
  return api as unknown as ToolApi;
}
const env = (api: ToolApi = fakeApi(), extra: Partial<ToolEnv> = {}): ToolEnv => ({ api, now: () => NOW, operator: 'vodacom', ...extra });
const J = async (name: string, input: unknown, e = env()) => JSON.parse(await executeTool(name, input, e));

test('tools: pacote ativo e histórico compactos e ordenados', async () => {
  const a = await J('get_active_package', {});
  assert.equal(a.active.status, 'active');
  assert.equal(a.active.usedGb, 1.23);
  const h = await J('get_package_history', { limit: 2 });
  assert.equal(h.total, 3);
  assert.equal(h.records.length, 2);
  assert.ok(h.records[0].activatedAt > h.records[1].activatedAt);
});

test('tools: consumo por app corta o top-N e valida entradas', async () => {
  const u = await J('get_usage_by_app', { days: 7, limit: 3 });
  assert.equal(u.apps.length, 3);
  assert.equal(u.apps[0].sharePct, 12.3);
  assert.equal((await J('get_usage_by_app', { limit: 'x', days: -5 })).apps.length, 8);
  assert.equal((await J('get_usage_by_app', { limit: 999 })).apps.length, 20);
  assert.equal((await J('get_usage_by_app', null)).days, 7);
});

test('tools: resumo, plano ideal e padrão horário', async () => {
  assert.equal((await J('get_usage_summary', { days: 10 })).avgMobileGbPerDay, 0.7);
  const p = await J('get_ideal_plan', {});
  assert.equal(p.options.length, 4);
  assert.equal(p.need.dailyGb, 0.33);
  const h = await J('get_hourly_pattern', { days: 7 });
  assert.equal(h.hourTotalsMb.length, 24);
  assert.equal(h.topHours[0].hour, 23);
});

test('tools: nunca lança — erros viram {error}', async () => {
  const bad = fakeApi({ records: { list: async () => { throw new Error('boom'); } } });
  const r = await J('get_active_package', {}, env(bad));
  assert.equal(r.error, 'TOOL_FAILED');
  assert.equal((await J('nao_existe', {})).error, 'UNKNOWN_TOOL');
});

test('tools: resultado nunca passa de 8 KB', async () => {
  const big = { items: Array.from({ length: 2000 }, (_, i) => ({ i, t: 'x'.repeat(20) })) };
  const s = fit(big);
  assert.ok(s.length <= MAX_RESULT_CHARS);
  assert.equal(JSON.parse(s).truncated, true);
  assert.equal(JSON.parse(fit('y'.repeat(20000))).error, 'RESULT_TOO_LARGE');
});

test('tools: propose_register_package nunca regista e valida', async () => {
  const ok = await executeTool('propose_register_package', { packageId: 'v-semanal200', activatedAtHint: NOW - 3_600_000 }, env(fakeApi(), { hasPackage: (id) => id === 'v-semanal200' }));
  assert.deepEqual(parseProposal(ok), { packageId: 'v-semanal200', activatedAt: NOW - 3_600_000 });
  assert.equal((await J('propose_register_package', { packageId: 'zzz' }, env(fakeApi(), { hasPackage: () => false }))).error, 'UNKNOWN_PACKAGE');
  assert.match((await J('propose_register_package', { packageId: '../x y' })).error, /INVALID_INPUT/);
  assert.equal(parseProposal(JSON.stringify({ error: 'x' })), null);
  const future = await J('propose_register_package', { packageId: 'a', activatedAtHint: NOW + 99 * 3_600_000 });
  assert.equal(future.activatedAt, null);
});

const ctx = { now: NOW, timeZone: 'Africa/Maputo', operator: 'vodacom' };
const final = (text: string): AssistantResponse => ({ type: 'final', text, usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0 } });
const toolUse = (id: string, name: string, input: unknown = {}): AssistantResponse => ({ type: 'tool_use', assistantContent: [{ type: 'tool_use', id, name, input }], calls: [{ id, name, input }] });
const apiErr = (status: number, code: string) => Object.assign(new Error(code), { status, code });

test('ciclo: tool_use → tool_result → final, reenviando assistantContent inalterado', async () => {
  const seen: AssistantRequest[] = [];
  const script: AssistantResponse[] = [toolUse('t1', 'get_active_package'), final('Tens 1,2 GB.')];
  const labels: string[] = [];
  const r = await runAssistant({
    call: async (req) => { seen.push(JSON.parse(JSON.stringify(req))); return script.shift()!; },
    question: 'Quanto tenho?', context: ctx, tools: env(), onTool: (_n, l) => labels.push(l),
  });
  assert.equal(r.kind, 'final');
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1]!.messages[1], { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'get_active_package', input: {} }] });
  const last = seen[1]!.messages[2]!;
  assert.equal(last.role, 'user');
  const blk = (last.content as { type: string; tool_use_id: string; content: string }[])[0]!;
  assert.equal(blk.type, 'tool_result');
  assert.equal(blk.tool_use_id, 't1');
  assert.ok(blk.content.length <= MAX_RESULT_CHARS);
  assert.deepEqual(labels, ['o teu pacote ativo']);
});

test('ciclo: proposta fica registada na resposta final', async () => {
  const script = [toolUse('p1', 'propose_register_package', { packageId: 'v-diario20' }), final('Queres registar?')];
  const r = await runAssistant({ call: async () => script.shift()!, question: 'comprei o diário', context: ctx, tools: env() });
  assert.equal(r.kind === 'final' && r.proposal?.packageId, 'v-diario20');
});

test('ciclo: limite de voltas', async () => {
  let n = 0;
  const r = await runAssistant({ call: async () => (n++, toolUse('t' + n, 'get_ideal_plan')), question: 'q', context: ctx, tools: env() });
  assert.deepEqual(r, { kind: 'fallback', reason: 'turns' });
  assert.equal(n, MAX_TURNS);
});

test('ciclo: erros do contrato', async () => {
  const run = (e: unknown) => runAssistant({ call: async () => { throw e; }, question: 'q', context: ctx, tools: env() });
  assert.deepEqual(await run(apiErr(503, 'ASSISTANT_DISABLED')), { kind: 'fallback', reason: 'disabled' });
  assert.deepEqual(await run(apiErr(429, 'ASSISTANT_LIMIT')), { kind: 'limit', message: LIMIT_MESSAGE });
  assert.deepEqual(await run(apiErr(502, 'BAD_GATEWAY')), { kind: 'fallback', reason: 'server' });
  assert.deepEqual(await run(apiErr(0, 'NETWORK')), { kind: 'fallback', reason: 'network' });
  assert.deepEqual(await run(new TypeError('x')), { kind: 'fallback', reason: 'network' });
});

test('ciclo: cancelamento e timeout', async () => {
  const ctrl = new AbortController();
  const hang = (_: AssistantRequest, s: AbortSignal) => new Promise<AssistantResponse>((_res, rej) => s.addEventListener('abort', () => rej(new Error('aborted'))));
  const p = runAssistant({ call: hang, question: 'q', context: ctx, tools: env(), signal: ctrl.signal });
  ctrl.abort();
  assert.deepEqual(await p, { kind: 'cancelled' });
  assert.deepEqual(await runAssistant({ call: hang, question: 'q', context: ctx, tools: env(), timeoutMs: 20 }), { kind: 'fallback', reason: 'timeout' });
});

test('ciclo: resposta inválida cai no classificador; histórico é enviado', async () => {
  assert.deepEqual(await runAssistant({ call: async () => final('  '), question: 'q', context: ctx, tools: env() }), { kind: 'fallback', reason: 'invalid' });
  let first: AssistantRequest | null = null;
  await runAssistant({ call: async (r) => ((first = r), final('ok')), question: 'e agora?', history: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], context: ctx, tools: env() });
  assert.equal((first as AssistantRequest | null)?.messages.length, 3);
});

test('assistente desligado em testes e com EXPO_PUBLIC_ASSISTANT=0', () => {
  assert.equal(assistantEnabled({ JEST_WORKER_ID: '1' }), false);
  assert.equal(assistantEnabled({ EXPO_PUBLIC_ASSISTANT: '0' }), false);
  assert.equal(assistantEnabled({}), true);
});

/* ---------------- 4 tools novas ---------------- */

test('tools: list_packages (máx. 30, indisponível sem fonte)', async () => {
  const many = Array.from({ length: 45 }, (_, i) => ({ packageId: 'p' + i, name: 'Pacote ' + i, priceMzn: 10.6 + i, gb: 1.234, validityDays: 7 }));
  const r = await J('list_packages', {}, env(fakeApi(), { listPackages: () => many }));
  assert.equal(r.packages.length, 30);
  assert.deepEqual(r.packages[0], { packageId: 'p0', name: 'Pacote 0', priceMzn: 11, gb: 1.23, validityDays: 7 });
  assert.equal((await J('list_packages', {})).error, 'UNAVAILABLE');
});

test('tools: get_usage_by_day devolve um valor por dia, ordenado, com dias locais', async () => {
  const calls: [number, number][] = [];
  const api = fakeApi({ usage: { overview: async (from: number, to: number) => { calls.push([from, to]); return { mobile: { gb: 0.5, backgroundGb: 0, lastHour: null }, wifi: { gb: 1.005, backgroundGb: 0, lastHour: null }, sims: [] }; } } });
  const r = await J('get_usage_by_day', { days: 3 }, env(api, { timeZone: 'Africa/Maputo' }));
  assert.equal(r.byDay.length, 3);
  assert.deepEqual(r.byDay.map((d: { day: string }) => d.day), ['2026-12-10', '2026-12-11', '2026-12-12']);
  assert.equal(r.totalMobileGb, 1.5);
  assert.equal(r.byDay[0].mobileGb, 0.5);
  // Maputo = UTC+2: o dia 12 começa às 22:00 UTC do dia 11 e acaba em `now`.
  assert.equal(calls[2]![0], Date.UTC(2026, 11, 11, 22));
  assert.equal(calls[2]![1], NOW);
  assert.equal(calls[1]![1] - calls[1]![0], 86_400_000);
  assert.equal((await J('get_usage_by_day', { days: 999 }, env(api))).byDay.length, 30);
  assert.equal((await J('get_usage_by_day', {}, env(api))).byDay.length, 7);
  const bad = fakeApi({ usage: { overview: async () => { throw new Error('x'); } } });
  assert.equal((await J('get_usage_by_day', { days: 2 }, env(bad))).error, 'TOOL_FAILED');
});

test('tools: get_insights (máx. 8, texto curto)', async () => {
  const insights = Array.from({ length: 12 }, (_, i) => ({ id: 'i' + i, kind: 'usage', tone: 'teal', icon: 'x', title: 'T' + i, body: 'b'.repeat(500), at: 0, target: 'Usage' }));
  const r = await J('get_insights', {}, env(fakeApi({ insights: { list: async () => ({ insights }) } })));
  assert.equal(r.insights.length, 8);
  assert.equal(r.insights[0].body.length, 220);
  assert.deepEqual(Object.keys(r.insights[0]).sort(), ['body', 'kind', 'title']);
});

test('tools: open_screen só sugere (valida o enum)', async () => {
  assert.deepEqual(await J('open_screen', { screen: 'Packages', reason: 'ver pacotes' }), { suggested: true, screen: 'Packages', reason: 'ver pacotes' });
  assert.deepEqual(await J('open_screen', { screen: 'Settings' }), { suggested: true, screen: 'Settings' });
  assert.equal((await J('open_screen', { screen: 'Admin' })).error, 'UNKNOWN_SCREEN');
  assert.equal((await J('open_screen', {})).error, 'UNKNOWN_SCREEN');
  assert.equal(parseSuggestedScreen(JSON.stringify({ suggested: true, screen: 'Nope' })), null);
  for (const n of ['list_packages', 'get_usage_by_day', 'get_insights', 'open_screen']) assert.ok(TOOL_LABELS[n]);
});

/* ---------------- runAssistant com streaming ---------------- */

type Call = (req: AssistantRequest, signal: AbortSignal, cb: AssistantCallbacks) => Promise<AssistantResponse>;

test('stream: várias voltas, o texto provisório da vez com tools é substituído', async () => {
  const seen: { text: string; turn: number }[] = [];
  const script: Call[] = [
    async (_r, _s, cb) => { cb.onMeta?.('modelo-a'); cb.onDelta?.('Vou ver'); cb.onDelta?.(' os dados.'); return toolUse('t1', 'get_active_package'); },
    async (_r, _s, cb) => { cb.onDelta?.('Tens '); cb.onDelta?.('1,2 GB.'); return { type: 'final', text: 'Tens 1,2 GB.', usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0 }, model: 'modelo-b' }; },
  ];
  const r = await runAssistant({ call: (a, b, c) => script.shift()!(a, b, c), question: 'q', context: ctx, tools: env(), onText: (text, info) => seen.push({ text, turn: info.turn }) });
  assert.deepEqual(seen, [{ text: 'Vou ver', turn: 1 }, { text: 'Vou ver os dados.', turn: 1 }, { text: 'Tens ', turn: 2 }, { text: 'Tens 1,2 GB.', turn: 2 }]);
  assert.equal(r.kind === 'final' && r.text, 'Tens 1,2 GB.');
  assert.equal(r.kind === 'final' && r.model, 'modelo-b');
  assert.equal(r.kind === 'final' && r.interrupted, undefined);
});

test('stream: corte com texto parcial → final interrupted; sem texto → fallback', async () => {
  const cut = apiErr(0, 'STREAM_CUT');
  const r = await runAssistant({ call: async (_r, _s, cb) => { cb.onDelta?.('Resposta '); cb.onDelta?.('parcial'); throw cut; }, question: 'q', context: ctx, tools: env() });
  assert.equal(r.kind, 'final');
  assert.ok(r.kind === 'final' && r.interrupted === true && r.text === 'Resposta parcial' && r.screens.length === 0);
  assert.deepEqual(await runAssistant({ call: async () => { throw cut; }, question: 'q', context: ctx, tools: env() }), { kind: 'fallback', reason: 'network' });
  // texto de uma vez anterior com tools não conta como parcial
  const script: Call[] = [async (_r, _s, cb) => { cb.onDelta?.('provisório'); return toolUse('t1', 'get_insights'); }, async () => { throw cut; }];
  assert.equal((await runAssistant({ call: (a, b, c) => script.shift()!(a, b, c), question: 'q', context: ctx, tools: env(fakeApi({ insights: { list: async () => ({ insights: [] }) } })) })).kind, 'fallback');
  // limite/desativado nunca viram parcial
  assert.equal((await runAssistant({ call: async (_r, _s, cb) => { cb.onDelta?.('x'); throw apiErr(429, 'ASSISTANT_LIMIT'); }, question: 'q', context: ctx, tools: env() })).kind, 'limit');
});

test('stream: cancelamento com texto parcial continua a ser cancelled', async () => {
  const ctrl = new AbortController();
  const r = await runAssistant({ signal: ctrl.signal, call: async (_r, _s, cb) => { cb.onDelta?.('abc'); ctrl.abort(); throw new Error('aborted'); }, question: 'q', context: ctx, tools: env() });
  assert.deepEqual(r, { kind: 'cancelled' });
});

test('ciclo: open_screen → screens (sem repetidos, máx. 2, só do enum)', async () => {
  const script: AssistantResponse[] = [
    { type: 'tool_use', assistantContent: [], calls: [
      { id: 'a', name: 'open_screen', input: { screen: 'Usage', reason: 'ver consumo' } },
      { id: 'b', name: 'open_screen', input: { screen: 'Usage' } },
      { id: 'c', name: 'open_screen', input: { screen: 'Nada' } },
      { id: 'd', name: 'open_screen', input: { screen: 'SettingsAlerts' } },
      { id: 'e', name: 'open_screen', input: { screen: 'Packages' } },
    ] },
    final('Vê aqui.'),
  ];
  const r = await runAssistant({ call: async () => script.shift()!, question: 'q', context: ctx, tools: env() });
  assert.ok(r.kind === 'final');
  assert.deepEqual(r.screens, [{ screen: 'Usage', reason: 'ver consumo' }, { screen: 'SettingsAlerts' }]);
});

/* ---------------- parser SSE ---------------- */

test('sse: eventos, CRLF, comentários e data multi-linha', () => {
  const got: SseEvent[] = [];
  const p = createSseParser((e) => got.push(e));
  p.push(': ping\n\nevent: meta\ndata: {"model":"m"}\n\n');
  p.push('event: delta\r\ndata: {"text":"a"}\r\n\r\n');
  p.push('event: x\ndata: linha1\ndata: linha2\n\n');
  p.push('data:sem-espaco\n\n');
  assert.deepEqual(got, [
    { event: 'meta', data: '{"model":"m"}' },
    { event: 'delta', data: '{"text":"a"}' },
    { event: 'x', data: 'linha1\nlinha2' },
    { event: 'message', data: 'sem-espaco' },
  ]);
});

test('sse: pedaços partidos em qualquer ponto (incluindo \\r\\n e UTF-8) dão o mesmo resultado', () => {
  const src = 'event: delta\r\ndata: {"text":"não, é ç ✓"}\r\n\r\n: ping\r\nevent: final\ndata: {"text":"ok"}\n\n';
  const bytes = new TextEncoder().encode(src);
  const whole: SseEvent[] = [];
  const w = createSseParser((e) => whole.push(e));
  w.push(bytes);
  assert.equal(whole.length, 2);
  assert.equal(JSON.parse(whole[0]!.data).text, 'não, é ç ✓');
  for (let size = 1; size <= 7; size++) {
    const got: SseEvent[] = [];
    const p = createSseParser((e) => got.push(e));
    for (let i = 0; i < bytes.length; i += size) p.push(bytes.subarray(i, i + size));
    p.end();
    assert.deepEqual(got, whole, `chunks de ${size}`);
  }
  // evento sem linha em branco final é descartado
  const inc: SseEvent[] = [];
  const q = createSseParser((e) => inc.push(e));
  q.push('event: final\ndata: {}');
  q.end();
  assert.equal(inc.length, 0);
});

/* ---------------- streamAssistant ---------------- */

const enc = new TextEncoder();
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** fetch falso: devolve um stream de pedaços (strings) e respeita o signal. `hang` = nunca acaba. */
function streamFetch(chunks: string[], o: { hang?: boolean; status?: number; delayMs?: number } = {}): { f: typeof fetch; reqs: { url: string; init: RequestInit }[] } {
  const reqs: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    reqs.push({ url: String(url), init });
    const signal = init.signal as AbortSignal;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        signal.addEventListener('abort', () => { try { c.error(new Error('aborted')); } catch { /* já fechado */ } });
        let i = 0;
        const next = () => {
          if (signal.aborted) return;
          if (i < chunks.length) { c.enqueue(enc.encode(chunks[i++]!)); setTimeout(next, o.delayMs ?? 0); }
          else if (!o.hang) c.close();
        };
        next();
      },
    });
    return new Response(body, { status: o.status ?? 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  return { f, reqs };
}
const baseOpts = { url: 'https://relay.example/v1/assistant', body: { messages: [{ role: 'user' as const, content: 'oi' }], context: ctx }, headers: async () => ({ authorization: 'Bearer tok' }) };
const collect = () => { const ev: AssistantStreamEvent[] = []; return { ev, onEvent: (e: AssistantStreamEvent) => { ev.push(e); } }; };

test('streamAssistant: meta, deltas e final; envia stream:true e cabeçalhos', async () => {
  const { f, reqs } = streamFetch([sse('meta', { model: 'm' }), ': ping\n\n', sse('delta', { text: 'Olá ' }), sse('delta', { text: 'mundo' }).slice(0, 15), sse('delta', { text: 'mundo' }).slice(15), sse('final', { text: 'Olá mundo', usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0 }, model: 'm' })]);
  const c = collect();
  await streamAssistant({ ...baseOpts, fetchImpl: f, onEvent: c.onEvent });
  assert.deepEqual(c.ev.map((e) => e.type), ['meta', 'delta', 'delta', 'final']);
  assert.equal(c.ev.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join(''), 'Olá mundo');
  const h = reqs[0]!.init.headers as Record<string, string>;
  assert.equal(h.accept, 'text/event-stream');
  assert.equal(h.authorization, 'Bearer tok');
  assert.equal(JSON.parse(reqs[0]!.init.body as string).stream, true);
});

test('streamAssistant: tool_use é terminal', async () => {
  const { f } = streamFetch([sse('tool_use', { assistantContent: [{ type: 'tool_use', id: 't', name: 'get_insights', input: {} }], calls: [{ id: 't', name: 'get_insights', input: {} }], usage: {}, model: 'm' })]);
  const c = collect();
  await streamAssistant({ ...baseOpts, fetchImpl: f, onEvent: c.onEvent });
  assert.equal(c.ev.length, 1);
  assert.equal(c.ev[0]!.type === 'tool_use' && c.ev[0].calls[0]!.name, 'get_insights');
});

test('streamAssistant: erro HTTP com JSON → ApiError; 401 → repete com cabeçalhos novos', async () => {
  const errFetch = ((status: number, code: string) => async () => new Response(JSON.stringify({ error: { code, message: 'msg ' + code } }), { status, headers: { 'content-type': 'application/json' } })) as unknown as (s: number, c: string) => typeof fetch;
  for (const [status, code] of [[429, 'ASSISTANT_LIMIT'], [503, 'ASSISTANT_DISABLED'], [502, 'ASSISTANT_UNAVAILABLE'], [400, 'VALIDATION']] as const) {
    await assert.rejects(streamAssistant({ ...baseOpts, fetchImpl: errFetch(status, code), onEvent: () => undefined }), (e: unknown) => e instanceof ApiError && e.status === status && e.code === code);
  }
  let n = 0;
  const f401 = (async (_u: string, init: RequestInit) => {
    n++;
    if ((init.headers as Record<string, string>).authorization === 'Bearer old') return new Response('{"error":{"code":"UNAUTHORIZED","message":"x"}}', { status: 401 });
    return new Response(enc.encode(sse('final', { text: 'ok', usage: {} })), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const c = collect();
  await streamAssistant({ ...baseOpts, headers: async () => ({ authorization: 'Bearer old' }), retryHeaders: async () => ({ authorization: 'Bearer new' }), fetchImpl: f401, onEvent: c.onEvent });
  assert.equal(n, 2);
  assert.equal(c.ev[0]!.type, 'final');
});

test('streamAssistant: falha de rede → NETWORK; corte sem terminal → STREAM_CUT; error do servidor → ApiError', async () => {
  await assert.rejects(streamAssistant({ ...baseOpts, fetchImpl: (async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch, onEvent: () => undefined }), (e: unknown) => e instanceof ApiError && e.code === 'NETWORK');
  const c = collect();
  await assert.rejects(streamAssistant({ ...baseOpts, fetchImpl: streamFetch([sse('delta', { text: 'a' })]).f, onEvent: c.onEvent }), (e: unknown) => e instanceof ApiError && e.code === 'STREAM_CUT');
  assert.equal(c.ev.length, 1);
  await assert.rejects(streamAssistant({ ...baseOpts, fetchImpl: streamFetch([sse('delta', { text: 'a' }), sse('error', { code: 'ASSISTANT_UNAVAILABLE', message: 'caiu' })]).f, onEvent: () => undefined }), (e: unknown) => e instanceof ApiError && e.code === 'ASSISTANT_UNAVAILABLE');
});

test('streamAssistant: inatividade → TIMEOUT; a atividade renova o prazo; abort respeitado', async () => {
  await assert.rejects(streamAssistant({ ...baseOpts, inactivityMs: 40, fetchImpl: streamFetch([sse('delta', { text: 'a' })], { hang: true }).f, onEvent: () => undefined }), (e: unknown) => e instanceof ApiError && e.code === 'TIMEOUT');
  // 6 pedaços com 25 ms entre si (150 ms no total) > 60 ms de inatividade, mas nunca ficam 60 ms calados
  const parts = [sse('delta', { text: '1' }), sse('delta', { text: '2' }), sse('delta', { text: '3' }), sse('delta', { text: '4' }), sse('delta', { text: '5' }), sse('final', { text: '12345', usage: {} })];
  const c = collect();
  await streamAssistant({ ...baseOpts, inactivityMs: 60, fetchImpl: streamFetch(parts, { delayMs: 25 }).f, onEvent: c.onEvent });
  assert.equal(c.ev.at(-1)!.type, 'final');
  const ctrl = new AbortController();
  const p = streamAssistant({ ...baseOpts, signal: ctrl.signal, fetchImpl: streamFetch([sse('delta', { text: 'a' })], { hang: true }).f, onEvent: () => ctrl.abort() });
  await assert.rejects(p, (e: unknown) => e instanceof ApiError && e.code === 'ABORTED');
  const done = new AbortController();
  done.abort();
  await assert.rejects(streamAssistant({ ...baseOpts, signal: done.signal, fetchImpl: streamFetch([]).f, onEvent: () => undefined }), (e: unknown) => e instanceof ApiError && e.code === 'ABORTED');
});

test('streamAssistant: servidor sem stream (JSON simples) também funciona', async () => {
  const f = (async () => new Response(JSON.stringify({ type: 'final', text: 'direto', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const c = collect();
  await streamAssistant({ ...baseOpts, fetchImpl: f, onEvent: c.onEvent });
  assert.equal(c.ev[0]!.type === 'final' && c.ev[0].text, 'direto');
});

/* ---------------- id de instalação ---------------- */

test('installId: válido, persistente e estável', async () => {
  const id = newInstallId();
  assert.ok(isValidInstallId(id));
  assert.notEqual(newInstallId(), id);
  let saved: unknown = null;
  const store = { read: async () => saved, write: async (v: string) => { saved = v; } };
  const a = await getInstallId(store);
  assert.ok(isValidInstallId(a));
  assert.equal(await getInstallId(store), a);
  saved = 'inválido!';
  assert.ok(isValidInstallId(await getInstallId(store)));
  assert.ok(isValidInstallId(await getInstallId({ read: async () => { throw new Error('x'); }, write: async () => { throw new Error('y'); } })));
});
