import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, register, H, D } from './helpers.ts';

const GB = 1024 ** 3;

test('catálogo público com ETag', async () => {
  const api = await start();
  try {
    const c = await api.call('GET', '/v1/catalog');
    assert.equal(c.status, 200);
    const sellable = c.body.packages.filter((p: { retired: boolean }) => !p.retired);
    assert.equal(sellable.length, 63, 'Vodacom 29 + Tmcel 24 + Movitel 10 (menu *155#)');
    assert.equal(sellable.filter((p: { operator: string }) => p.operator === 'movitel').length, 10);
    const mDia20 = c.body.packages.find((p: { id: string }) => p.id === 'm-diario20');
    assert.deepEqual([mDia20.price, mDia20.mb, mDia20.days], [20, 680, 1]);
    const mHora = c.body.packages.find((p: { id: string }) => p.id === 'm-hora5');
    assert.deepEqual([mHora.price, mHora.mb, mHora.hours], [5, 175, 6]);
    assert.ok(c.body.packages.some((p: { id: string; retired: boolean }) => p.id === 't-ilimitado200' && p.retired), 'retirados continuam legíveis');
    assert.equal(c.body.operators.length, 3);
    const s200 = c.body.packages.find((p: { id: string }) => p.id === 'v-semanal200');
    assert.deepEqual([s200.price, s200.mb, s200.days, s200.activation], [200, 6661, 7, '*111# › 5 Internet › escolher a validade']);
    const wa = c.body.packages.find((p: { id: string }) => p.id === 'v-whatsappfacebook10');
    assert.deepEqual([wa.price, wa.mb, wa.apps], [10, 333, ['WhatsApp', 'Facebook']]);
    const ng = c.body.packages.find((p: { id: string }) => p.id === 't-netgirosemanal100');
    assert.deepEqual([ng.price, ng.mb, ng.days, ng.bonus.mb, ng.bonus.fromHour], [100, 3800, 7, 3800, 18]);
    const mc = c.body.packages.find((p: { id: string }) => p.id === 't-maxcontrole35');
    assert.deepEqual([mc.price, mc.gb, mc.days, mc.plan], [600, 35, 60, 'postpaid']);
    const again = await api.call('GET', '/v1/catalog', { headers: { 'if-none-match': c.headers.get('etag')! } });
    assert.equal(again.status, 304);
  } finally {
    await api.close();
  }
});

test('registos: criar, validar, conflito, substituir, desfazer, editar, filtros', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const now = api.clock.t;
    const post = (body: unknown, key?: string) => api.call('POST', '/v1/records', { token, body, headers: key ? { 'idempotency-key': key } : {} });

    // validações
    assert.equal((await post({ packageId: 'v-xpto', activatedAt: now })).status, 400);
    const fut = await post({ packageId: 'v-semanal200', activatedAt: now + H });
    assert.equal(fut.status, 400);
    assert.match(fut.body.error.message, /futuro/);
    assert.equal((await post({ packageId: 'v-semanal200', activatedAt: now - 61 * D })).status, 400);

    // histórico: 3 pacotes expirados com consumo + 1 ativo
    const ids: string[] = [];
    for (const k of [3, 2, 1]) {
      const r = await post({ packageId: 'v-semanal200', activatedAt: now - k * 7 * D - 2 * H, mode: 'new' });
      assert.equal(r.status, 201, r.text);
      ids.push(r.body.record.id);
      await api.call('POST', `/v1/records/${r.body.record.id}/readings`, { token, body: { remainingGb: 2.6, source: 'ussd' } });
    }
    const act = await post({ packageId: 'v-semanal200', activatedAt: now - 6 * D - 21 * H, mode: 'new' }, 'k1');
    assert.equal(act.body.record.status, 'active');
    assert.equal(act.body.record.freeGb, 6.505);

    // idempotência: mesmo pedido repetido (rede instável) não duplica
    const again = await post({ packageId: 'v-semanal200', activatedAt: now - 6 * D - 21 * H }, 'k1');
    assert.equal(again.status, 200);
    assert.equal(again.body.record.id, act.body.record.id);
    // duplicado sem chave → 409
    assert.equal((await post({ packageId: 'v-semanal200', activatedAt: now - 6 * D - 21 * H })).body.error.code, 'DUPLICATE');

    // leitura de saldo → consumo, custo e perda
    const rd = await api.call('POST', `/v1/records/${act.body.record.id}/readings`, { token, body: { remainingGb: 2.7, source: 'sms' } });
    assert.equal(rd.body.record.usedGb, 3.805);
    assert.equal(rd.body.record.costPerUsedGb, 52.56);
    assert.equal((await api.call('POST', `/v1/records/${act.body.record.id}/readings`, { token, body: { remainingGb: 50, source: 'sms' } })).status, 400);

    // verificar conflito antes de registar
    const chk = await api.call('POST', '/v1/records/check', { token, body: { packageId: 'v-semanal200', activatedAt: now } });
    assert.equal(chk.body.conflict.id, act.body.record.id);
    assert.equal((await api.call('POST', '/v1/records/check', { token, body: { packageId: 't-netgirodiario20', activatedAt: now } })).body.conflict, null);
    // pacotes retirados já não podem ser registados
    assert.match((await post({ packageId: 't-ilimitado200', activatedAt: now - H })).body.error.message, /já não é vendido/);

    // substituir
    const rep = await post({ packageId: 'v-semanal200', activatedAt: now, mode: 'replace' });
    assert.deepEqual(rep.body.replaced, [act.body.record.id]);
    let list = await api.call('GET', '/v1/records', { token });
    assert.equal(list.body.records.find((r: { id: string }) => r.id === act.body.record.id).status, 'replaced');
    assert.equal(list.body.counts.active, 1);

    // desfazer = apagar o novo → o anterior volta a ativo
    assert.equal((await api.call('DELETE', `/v1/records/${rep.body.record.id}`, { token })).status, 204);
    list = await api.call('GET', '/v1/records', { token });
    assert.equal(list.body.records.find((r: { id: string }) => r.id === act.body.record.id).status, 'active');
    assert.equal(list.body.records.length, 4);

    // resumo e filtros
    assert.equal(list.body.summary.spent, 800);
    assert.deepEqual(list.body.counts, { all: 4, active: 1, expired: 3, loss: 3 });
    const loss = await api.call('GET', '/v1/records?status=loss', { token });
    assert.equal(loss.body.records.length, 3);
    assert.equal(loss.body.summary.lostGb, 7.8);
    assert.equal(Math.round(loss.body.summary.lostMzn), 240);
    assert.equal((await api.call('GET', '/v1/records?status=xyz', { token })).status, 400);
    assert.ok(list.body.months.length >= 1);

    // editar hora
    const ed = await api.call('PATCH', `/v1/records/${act.body.record.id}`, { token, body: { activatedAt: now - 2 * D } });
    assert.equal(ed.body.record.activatedAt, now - 2 * D);
    assert.equal(ed.body.record.expiresAt, now + 5 * D);

    // conciliação
    const rec = await api.call('GET', `/v1/records/${act.body.record.id}/reconciliation`, { token });
    assert.equal(rec.body.reconciliation.operatorUsedGb, 3.805);
    assert.equal(rec.body.reconciliation.costPerBoughtGb, 30.75);
    assert.equal(rec.body.reading.source, 'sms');
    assert.equal(rec.body.idealDailyMb, 952);
  } finally {
    await api.close();
  }
});

test('isolamento: um utilizador não vê nem altera dados de outro', async () => {
  const api = await start();
  try {
    const a = await register(api, '841111111');
    const b = await register(api, '842222222');
    const r = await api.call('POST', '/v1/records', { token: a.token, body: { packageId: 'v-diario20', activatedAt: api.clock.t - H } });
    const id = r.body.record.id;
    assert.equal((await api.call('GET', `/v1/records/${id}`, { token: b.token })).status, 404);
    assert.equal((await api.call('DELETE', `/v1/records/${id}`, { token: b.token })).status, 404);
    assert.equal((await api.call('PATCH', `/v1/records/${id}`, { token: b.token, body: { activatedAt: api.clock.t - H } })).status, 404);
    assert.equal((await api.call('POST', `/v1/records/${id}/readings`, { token: b.token, body: { remainingGb: 0, source: 'manual' } })).status, 404);
    assert.equal((await api.call('GET', '/v1/records', { token: b.token })).body.records.length, 0);
    const sessA = (await api.call('GET', '/v1/me/sessions', { token: a.token })).body.sessions[0].id;
    assert.equal((await api.call('DELETE', `/v1/me/sessions/${sessA}`, { token: b.token })).status, 404);
  } finally {
    await api.close();
  }
});

test('consumo: envio idempotente, por app, mapa de horas no fuso do utilizador, atribuição aos pacotes', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const now = api.clock.t; // 10 dez 2026 18:41 UTC = 20:41 em Maputo
    const hour0 = Math.floor(now / H) * H;
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: now - 3 * D } });
    const buckets = [];
    for (let h = 1; h <= 48; h++) {
      buckets.push({ hour: hour0 - h * H, packageName: 'com.zhiliaoapp.musically', label: 'TikTok', fgBytes: 30 * 1024 * 1024, bgBytes: 4 * 1024 * 1024 });
      buckets.push({ hour: hour0 - h * H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 8 * 1024 * 1024, bgBytes: 2 * 1024 * 1024 });
    }
    const up = await api.call('POST', '/v1/usage', { token, body: { buckets } });
    assert.equal(up.body.accepted, 96);
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets } })).body.accepted, 96, 'reenvio substitui');
    const bad = await api.call('POST', '/v1/usage', { token, body: { buckets: [{ hour: hour0 + 1234, packageName: 'x', label: 'x', fgBytes: 1, bgBytes: 1 }] } });
    assert.equal(bad.status, 400);
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets: [{ hour: hour0 + 5 * H, packageName: 'x', label: 'x', fgBytes: 1, bgBytes: 1 }] } })).status, 400);

    const apps = await api.call('GET', `/v1/usage/apps?from=${now - 7 * D}&to=${now}`, { token });
    assert.equal(apps.body.apps[0].label, 'TikTok');
    assert.equal(apps.body.apps[0].deltaPct, null, 'sem período anterior comparável não há variação');
    assert.ok(Math.abs(apps.body.apps[0].gb - (48 * 34) / 1024) < 1e-3);
    assert.ok(Math.abs(apps.body.backgroundGb - (48 * 6) / 1024) < 1e-3);

    const hm = await api.call('GET', `/v1/usage/heatmap?from=${now - 7 * D}&to=${now}`, { token });
    assert.equal(hm.body.mb.length, 7);
    assert.equal(hm.body.timeZone, 'Africa/Maputo');
    // 17:00 UTC de quinta = 19:00 em Maputo → linha 3 (quinta), coluna 19
    assert.equal(hm.body.mb[3][19], 44);
    assert.equal(hm.body.mb[3][21], 0, 'horas futuras vazias');
    const tt = await api.call('GET', `/v1/usage/heatmap?from=${now - 7 * D}&to=${now}&package=com.whatsapp&mode=background`, { token });
    assert.equal(tt.body.mb[3][19], 2);

    // sem leitura da operadora → consumo do pacote = medido no dispositivo
    const r = await api.call('GET', `/v1/records/${rec.body.record.id}`, { token });
    assert.ok(Math.abs(r.body.record.usedGb - (48 * 44) / 1024) < 1e-3, `usedGb ${r.body.record.usedGb}`);
    const rc = await api.call('GET', `/v1/records/${rec.body.record.id}/reconciliation`, { token });
    assert.equal(rc.body.reading, null);
    assert.equal(rc.body.daily.reduce((s: number, d: { mb: number }) => s + d.mb, 0), 48 * 44);
  } finally {
    await api.close();
  }
});

test('consumo Wi‑Fi separado do SIM: não gasta o pacote; filtros por rede e SIM; resumo', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const now = api.clock.t;
    const hour0 = Math.floor(now / H) * H;
    const rec = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: now - 3 * D } });
    const MB = 1024 * 1024;
    const buckets = [
      { hour: hour0 - H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 10 * MB, bgBytes: 2 * MB, net: 'mobile', sim: 1 },
      { hour: hour0 - H, packageName: 'com.google.android.youtube', label: 'YouTube', fgBytes: 900 * MB, bgBytes: 0, net: 'wifi' },
      { hour: hour0 - 2 * H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 6 * MB, bgBytes: 0, net: 'mobile', sim: 2 },
    ];
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets } })).body.accepted, 3);
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets: [{ ...buckets[0], net: 'satelite' }] } })).status, 400);
    assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets: [{ ...buckets[0], sim: 9 }] } })).status, 400);

    const q = `from=${now - 7 * D}&to=${now}`;
    const mobile = await api.call('GET', `/v1/usage/apps?${q}`, { token });
    assert.equal(mobile.body.net, 'mobile');
    assert.deepEqual(mobile.body.apps.map((a: { packageName: string }) => a.packageName), ['com.whatsapp'], 'o Wi‑Fi não aparece no consumo do SIM');
    assert.ok(Math.abs(mobile.body.totalGb - 18 / 1024) < 1e-4);
    const wifi = await api.call('GET', `/v1/usage/apps?${q}&net=wifi`, { token });
    assert.equal(wifi.body.apps[0].label, 'YouTube');
    assert.ok(Math.abs(wifi.body.totalGb - 900 / 1024) < 1e-4);
    const all = await api.call('GET', `/v1/usage/apps?${q}&net=all`, { token });
    assert.equal(all.body.apps.length, 2);
    const sim2 = await api.call('GET', `/v1/usage/apps?${q}&sim=2`, { token });
    assert.ok(Math.abs(sim2.body.totalGb - 6 / 1024) < 1e-4);
    assert.equal((await api.call('GET', `/v1/usage/apps?${q}&net=xx`, { token })).status, 400);

    // o pacote só gasta o consumo móvel (18 MB), nunca os 900 MB de Wi‑Fi
    const r = await api.call('GET', `/v1/records/${rec.body.record.id}`, { token });
    assert.ok(Math.abs(r.body.record.usedGb - 18 / 1024) < 1e-3, `usedGb ${r.body.record.usedGb}`);

    const ov = await api.call('GET', `/v1/usage/overview?${q}`, { token });
    assert.ok(Math.abs(ov.body.mobile.gb - 18 / 1024) < 1e-4);
    assert.ok(Math.abs(ov.body.wifi.gb - 900 / 1024) < 1e-4);
    assert.equal(ov.body.mobile.lastHour, hour0 - H);
    assert.deepEqual(ov.body.sims.map((x: { sim: number }) => x.sim), [1, 2]);

    // reenviar a mesma hora com outro SIM substitui (não duplica)
    await api.call('POST', '/v1/usage', { token, body: { buckets: [{ ...buckets[0], sim: 2 }] } });
    const ov2 = await api.call('GET', `/v1/usage/overview?${q}`, { token });
    assert.ok(Math.abs(ov2.body.mobile.gb - 18 / 1024) < 1e-4);
  } finally {
    await api.close();
  }
});

test('insights, pacote ideal e perguntar usam os dados reais', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const now = api.clock.t;
    // sem dados
    assert.equal((await api.call('GET', '/v1/insights/ideal', { token })).body.need, null);
    assert.match((await api.call('POST', '/v1/ask', { token, body: { question: 'quanto comprar para 7 dias?' } })).body.text, /não tenho dados/);

    // com pacotes ativos e algum consumo (< 7 dias, sem expirados), já estima necessidade e responde a gastos da semana
    const pre = await api.call('POST', '/v1/records', { token, body: { packageId: 'm-semanal100', activatedAt: now - 2 * D, mode: 'new' } });
    await api.call('POST', `/v1/records/${pre.body.record.id}/readings`, { token, body: { remainingGb: 2.5, source: 'manual' } });
    const preNeed = await api.call('POST', '/v1/ask', { token, body: { question: 'Quanto para 7 dias?' } });
    assert.equal(preNeed.body.intent, 'need');
    assert.ok(preNeed.body.calc);
    const preSpend = await api.call('POST', '/v1/ask', { token, body: { question: 'quanto gastei esta semana' } });
    assert.equal(preSpend.body.intent, 'spend');
    assert.match(preSpend.body.text, /100 MZN/);
    assert.ok(preSpend.body.calc);
    const preBal = await api.call('POST', '/v1/ask', { token, body: { question: 'qual é o meu saldo?' } });
    assert.equal(preBal.body.intent, 'balance');
    assert.ok(preBal.body.calc);
    const preForecast = await api.call('POST', '/v1/ask', { token, body: { question: 'Quando acaba o meu pacote?' } });
    assert.equal(preForecast.body.intent, 'forecast');
    assert.ok(preForecast.body.calc);
    await api.call('DELETE', `/v1/records/${pre.body.record.id}`, { token });

    // rota diária única (/v1/usage/daily) + intents offline de comparação e medição
    const h0 = Math.floor(now / H) * H;
    await api.call('POST', '/v1/usage', {
      token,
      body: {
        buckets: [
          { hour: h0 - H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 512 * 1024 * 1024, bgBytes: 0, net: 'mobile' },
          { hour: h0 - 9 * D, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: 256 * 1024 * 1024, bgBytes: 0, net: 'mobile' },
        ],
      },
    });
    const daily = await api.call('GET', '/v1/usage/daily?days=7', { token });
    assert.equal(daily.status, 200);
    assert.equal(daily.body.byDay.length, 7);
    assert.ok(daily.body.totalMobileGb > 0.45);
    const cmp = await api.call('POST', '/v1/ask', { token, body: { question: 'Gasto mais que antes?' } });
    assert.equal(cmp.body.intent, 'compare');
    assert.ok(cmp.body.calc);
    const health = await api.call('POST', '/v1/ask', { token, body: { question: 'A medição está a funcionar?' } });
    assert.equal(health.body.intent, 'health');

    for (const k of [4, 3, 2, 1]) {
      const r = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: now - k * 7 * D - 3 * H, mode: 'new' } });
      await api.call('POST', `/v1/records/${r.body.record.id}/readings`, { token, body: { remainingGb: 2.6, source: 'ussd' } });
    }
    const active = await api.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: now - 7 * D + 2 * H } });
    const ins = await api.call('GET', '/v1/insights', { token });
    const ids = ins.body.insights.map((i: { id: string }) => i.id);
    assert.ok(ids.includes(`expire-${active.body.record.id}`), ids.join());
    assert.ok(ids.includes('waste'));

    const ideal = await api.call('GET', '/v1/insights/ideal', { token });
    assert.equal(ideal.body.need.basis, 'records');
    assert.ok(Math.abs(ideal.body.need.weeklyGb - 3.91) < 0.01, JSON.stringify(ideal.body));
    assert.ok(ideal.body.options.every((o: { packageId: string }) => !/whatsapp|wftti|youtube|maxcontrole/.test(o.packageId)), 'pacote ideal só com pacotes de uso geral');
    const best = ideal.body.options[0];
    assert.equal(best.tag, 'best');
    const cur = ideal.body.options.find((o: { tag: string }) => o.tag === 'current');
    assert.equal(cur.packageId, 'v-semanal200');
    assert.ok(best.monthlyCost < cur.monthlyCost);
    assert.ok(best.savingsVsCurrent > 0);

    const a1 = await api.call('POST', '/v1/ask', { token, body: { question: 'Que pacotes deixei expirar?' } });
    assert.equal(a1.body.intent, 'lost');
    assert.match(a1.body.text, /10,4 GB/);
    assert.match(a1.body.text, /320 MZN/);
    const a2 = await api.call('POST', '/v1/ask', { token, body: { question: 'Quanto comprar para 7 dias?' } });
    assert.match(a2.body.text, /3,91 GB/);
    assert.ok(a2.body.calc);
    const a3 = await api.call('POST', '/v1/ask', { token, body: { question: 'qual é a capital?' } });
    assert.equal(a3.body.intent, 'unknown');
    assert.equal((await api.call('POST', '/v1/ask', { token, body: { question: '' } })).status, 400);
  } finally {
    await api.close();
  }
});

test('perfil, definições, exportação CSV, apagar dados e conta', async () => {
  const api = await start();
  try {
    const { token } = await register(api);
    const p = await api.call('PATCH', '/v1/me', { token, body: { name: 'Armenio A. Houane', email: 'a@exemplo.co.mz', operator: 'tmcel' } });
    assert.equal(p.body.user.name, 'Armenio A. Houane');
    assert.equal((await api.call('PATCH', '/v1/me', { token, body: { email: 'mau' } })).status, 400);
    assert.equal((await api.call('PATCH', '/v1/me', { token, body: { email: '' } })).body.user.email, null);

    const s = await api.call('PUT', '/v1/me/settings', { token, body: { theme: 'dark', lowBalancePct: 30, alerts: { night: true } } });
    assert.equal(s.body.settings.theme, 'dark');
    assert.equal(s.body.settings.alerts.night, true);
    assert.equal(s.body.settings.alerts.h24, true, 'fusão parcial mantém os outros');
    for (const bad of [{ theme: 'roxo' }, { lowBalancePct: 33 }, { alerts: { xpto: true } }, { timeZone: 'Marte/Base' }]) {
      assert.equal((await api.call('PUT', '/v1/me/settings', { token, body: bad })).status, 400, JSON.stringify(bad));
    }

    await api.call('POST', '/v1/records', { token, body: { packageId: 'v-diario20', activatedAt: api.clock.t - H } });
    const csv = await api.call('GET', '/v1/me/export.csv', { token });
    assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.match(csv.text, /Diário 20;vodacom/);

    assert.equal((await api.call('POST', '/v1/feedback', { token, body: { kind: 'prices', message: 'O Diário 20 mudou de preço', appVersion: '1.0.0' } })).status, 201);
    assert.equal((await api.call('POST', '/v1/feedback', { token, body: { kind: 'x', message: '' } })).status, 400);
    assert.equal((api.db.prepare('SELECT COUNT(*) AS n FROM feedback').get() as { n: number }).n, 1);
    assert.equal((await api.call('DELETE', '/v1/me/data', { token })).status, 204);
    assert.equal((await api.call('GET', '/v1/records', { token })).body.records.length, 0);
    assert.equal((await api.call('GET', '/v1/me', { token })).body.settings.theme, 'dark', 'definições mantêm-se');

    assert.equal((await api.call('DELETE', '/v1/me', { token, body: { password: 'errada123' } })).status, 400);
    assert.equal((await api.call('DELETE', '/v1/me', { token, body: { password: 'segura123' } })).status, 204);
    assert.equal((await api.call('GET', '/v1/me', { token })).status, 401);
    assert.equal((await api.call('POST', '/v1/auth/login', { body: { phone: '841234567', password: 'segura123' } })).status, 401);
  } finally {
    await api.close();
  }
});

test('persistência: dados e sessões sobrevivem a reiniciar o servidor', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'ds-persist-'));
  const dbPath = join(dir, 'p.db');
  const secret = 'z'.repeat(40);
  try {
    const a = await start({ dbPath, secret });
    const { token, refresh } = await register(a);
    const r = await a.call('POST', '/v1/records', { token, body: { packageId: 'v-semanal200', activatedAt: a.clock.t - D } });
    await a.call('PUT', '/v1/me/settings', { token, body: { seed: 'green' } });
    await a.call('POST', '/v1/usage', { token, body: { buckets: [{ hour: Math.floor(a.clock.t / H) * H - H, packageName: 'com.whatsapp', label: 'WhatsApp', fgBytes: GB, bgBytes: 0 }] } });
    await a.close();

    const b = await start({ dbPath, secret });
    const list = await b.call('GET', '/v1/records', { token });
    assert.equal(list.status, 200, 'o access token continua válido com o mesmo segredo');
    assert.equal(list.body.records[0].id, r.body.record.id);
    assert.equal(list.body.records[0].usedGb, 1);
    assert.equal((await b.call('GET', '/v1/me', { token })).body.settings.seed, 'green');
    assert.equal((await b.call('POST', '/v1/auth/refresh', { body: { refreshToken: refresh } })).status, 200);
    await b.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('atribuição do consumo: ofertas sociais só contam as suas apps; bónus NetGiro só à noite', async () => {
  const { attributeUsage } = await import('../src/routes/records.ts');
  const MB = 1024 * 1024;
  const t0 = new Date('2026-12-10T08:00:00Z').getTime(); // 10:00 em Maputo
  const rows = [
    { id: 'geral', package_id: 'v-diario50', activated_at: t0 - H, replaced_by: null },
    { id: 'wa', package_id: 'v-whatsapp5', activated_at: t0 - H, replaced_by: null },
  ];
  // 100 MB WhatsApp + 50 MB YouTube às 10h
  const u = attributeUsage(rows, [
    { hour: t0, package_name: 'com.whatsapp', b: 100 * MB },
    { hour: t0, package_name: 'com.google.android.youtube', b: 50 * MB },
  ], 'Africa/Maputo');
  assert.equal(Math.round(u.get('wa')! * 1024), 100, 'WhatsApp gasta primeiro o pacote social');
  assert.equal(Math.round(u.get('geral')! * 1024), 50, 'YouTube não pode usar o pacote WhatsApp');
  // Social esgotado (172 MB) → o resto do WhatsApp vai para o pacote geral
  const u2 = attributeUsage(rows, [{ hour: t0, package_name: 'com.whatsapp', b: 200 * MB }], 'Africa/Maputo');
  assert.equal(Math.round(u2.get('wa')! * 1024), 172);
  assert.equal(Math.round(u2.get('geral')! * 1024), 28);

  // NetGiro Diário 20 (800 MB + 800 MB bónus 18h–6h): às 20h em Maputo o bónus é gasto primeiro
  const ng = [{ id: 'ng', package_id: 't-netgirodiario20', activated_at: t0, replaced_by: null }];
  const night = new Date('2026-12-10T18:00:00Z').getTime(); // 20:00 Maputo
  const day = new Date('2026-12-10T10:00:00Z').getTime(); // 12:00 Maputo
  assert.equal(attributeUsage(ng, [{ hour: night, package_name: 'x', b: 300 * MB }], 'Africa/Maputo').get('ng'), 0, 'à noite: sai do bónus');
  assert.equal(Math.round(attributeUsage(ng, [{ hour: day, package_name: 'x', b: 300 * MB }], 'Africa/Maputo').get('ng')! * 1024), 300, 'de dia: sai do volume principal');
  assert.equal(Math.round(attributeUsage(ng, [{ hour: night, package_name: 'x', b: 1000 * MB }], 'Africa/Maputo').get('ng')! * 1024), 200, 'bónus esgotado → principal');
});

test('atribuição: o consumo depois de uma leitura de saldo é contado à parte (saldo não congela)', async () => {
  const { attributeUsage } = await import('../src/routes/records.ts');
  const MB = 1024 * 1024;
  const t0 = new Date('2026-12-10T06:00:00Z').getTime();
  const rows = [{ id: 'a', package_id: 'v-diario50', activated_at: t0 - H, replaced_by: null }];
  const hours = [
    { hour: t0, package_name: 'x', b: 100 * MB }, // antes da leitura
    { hour: t0 + 2 * H, package_name: 'x', b: 30 * MB }, // depois da leitura
  ];
  const after = new Map<string, number>();
  const total = attributeUsage(rows, hours, 'Africa/Maputo', new Map([['a', t0 + H]]), after);
  assert.equal(Math.round(total.get('a')! * 1024), 130);
  assert.equal(Math.round(after.get('a')! * 1024), 30, 'só o que foi gasto depois da leitura');
});

test('o catálogo usado nos testes da app está atualizado', async () => {
  const { readFileSync } = await import('node:fs');
  const { catalogJson } = await import('../scripts/export-catalog.ts');
  const fixture = readFileSync(new URL('../../src/__tests__/fixtures/catalog.json', import.meta.url), 'utf8');
  assert.equal(fixture, catalogJson(), 'correr: node server/scripts/export-catalog.ts');
});
