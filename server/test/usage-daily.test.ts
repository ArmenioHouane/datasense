import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, register, H, D } from './helpers.ts';
import { hourlyRows, maybePurgeOldUsage, purgeOldUsage, usageRowsAuto, splitRange } from '../src/usage.ts';

const MB = 1024 * 1024;
type Sum = { fg: number; bg: number };
const sum = (rows: { fg_bytes: number; bg_bytes: number }[]): Sum => ({ fg: rows.reduce((s, r) => s + r.fg_bytes, 0), bg: rows.reduce((s, r) => s + r.bg_bytes, 0) });

function seed(api: Awaited<ReturnType<typeof start>>, userId: string, days: number) {
  const hour0 = Math.floor(api.clock.t / H) * H;
  const ins = api.db.prepare("INSERT INTO usage_hourly (user_id, hour, package_name, label, net, sim, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?,?)");
  for (let h = 1; h <= days * 24; h++) {
    ins.run(userId, hour0 - h * H, 'com.a', 'A', h % 5 === 0 ? 'wifi' : 'mobile', 1, (h % 7) * MB + 1, (h % 3) * MB);
    if (h % 2) ins.run(userId, hour0 - h * H, 'com.b', 'B', 'mobile', 1, MB, 7);
  }
}

test('usage_daily: POST preenche o dia (fuso do utilizador) e é idempotente', async () => {
  const api = await start();
  try {
    const { token, user } = await register(api);
    const hour0 = Math.floor(api.clock.t / H) * H;
    // 21:00 UTC de 9 dez = 23:00 em Maputo (9 dez); 22:00 UTC = 00:00 de 10 dez
    const a = hour0 - 21 * H + 0; // 9 dez 21:00 UTC
    const b = a + H; // 9 dez 22:00 UTC -> 10 dez 00:00 local
    const buckets = [
      { hour: a, packageName: 'com.x', label: 'X', fgBytes: 10 * MB, bgBytes: MB },
      { hour: b, packageName: 'com.x', label: 'X', fgBytes: 5 * MB, bgBytes: 0 },
    ];
    for (let i = 0; i < 2; i++) assert.equal((await api.call('POST', '/v1/usage', { token, body: { buckets } })).status, 200);
    const rows = api.db.prepare("SELECT day, fg_bytes, bg_bytes FROM usage_daily WHERE user_id = ? AND package_name = 'com.x' ORDER BY day").all(user.id) as { day: string; fg_bytes: number; bg_bytes: number }[];
    assert.deepEqual(rows.map((r) => [r.day, r.fg_bytes, r.bg_bytes]), [['2026-12-09', 10 * MB, MB], ['2026-12-10', 5 * MB, 0]]);
    // reenvio com valor diferente substitui (não soma)
    await api.call('POST', '/v1/usage', { token, body: { buckets: [{ ...buckets[0], fgBytes: 2 * MB }] } });
    const d9 = api.db.prepare("SELECT fg_bytes FROM usage_daily WHERE user_id = ? AND day = '2026-12-09' AND package_name = 'com.x'").get(user.id) as { fg_bytes: number };
    assert.equal(d9.fg_bytes, 2 * MB);
  } finally {
    await api.close();
  }
});

test('usage_daily: leituras por dia dão exatamente o mesmo que por hora (vários fusos, intervalos não alinhados)', async () => {
  const api = await start();
  try {
    const { user } = await register(api);
    seed(api, user.id, 40);
    for (const tz of ['Africa/Maputo', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland']) {
      api.db.prepare('DELETE FROM usage_daily WHERE user_id = ?').run(user.id);
      api.db.prepare('DELETE FROM usage_daily_meta WHERE user_id = ?').run(user.id); // backfill na primeira leitura
      const now = api.clock.t;
      for (const [from, to] of [[now - 7 * D, now], [now - 30 * D, now - 3 * D - 17 * 60_000], [now - 12 * D - 5 * H, now - 11 * D], [now - 2 * H, now]] as [number, number][]) {
        for (const net of ['mobile', 'wifi', 'all'] as const) {
          assert.deepEqual(sum(usageRowsAuto(api.db, user.id, from, to, tz, net)), sum(hourlyRows(api.db, user.id, from, to, net)), `${tz} ${net} ${new Date(from).toISOString()}`);
        }
      }
      const sp = splitRange(now - 30 * D, now, tz);
      assert.ok(sp.days, 'usa dias completos num intervalo de 30 dias');
    }
  } finally {
    await api.close();
  }
});

test('usage_daily: backfill do histórico existente e reconstrução ao mudar de fuso (via API)', async () => {
  const api = await start();
  try {
    const { token, user } = await register(api);
    seed(api, user.id, 20);
    const now = api.clock.t;
    const q = `from=${now - 14 * D}&to=${now}`;
    const before = (await api.call('GET', `/v1/usage/apps?${q}`, { token })).body.totalGb as number;
    assert.ok(before > 0);
    assert.ok((api.db.prepare('SELECT COUNT(*) AS n FROM usage_daily WHERE user_id = ?').get(user.id) as { n: number }).n > 0, 'backfill na primeira leitura');
    assert.equal((await api.call('PUT', '/v1/me/settings', { token, body: { timeZone: 'America/New_York' } })).status, 200);
    const after = (await api.call('GET', `/v1/usage/apps?${q}`, { token })).body.totalGb as number;
    assert.ok(Math.abs(after - before) < 1e-9, 'mesmo total noutro fuso');
    const meta = api.db.prepare('SELECT tz FROM usage_daily_meta WHERE user_id = ?').get(user.id) as { tz: string };
    assert.equal(meta.tz, 'America/New_York');
  } finally {
    await api.close();
  }
});

test('retenção: purgeOldUsage apaga horas > 90 dias e dias > 730 dias; o POST limpa no máximo 1x por dia', async () => {
  const api = await start();
  try {
    const { token, user } = await register(api);
    const now = api.clock.t;
    const hour0 = Math.floor(now / H) * H;
    const ih = api.db.prepare("INSERT INTO usage_hourly (user_id, hour, package_name, label, net, sim, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?,?)");
    ih.run(user.id, hour0 - 91 * D, 'com.old', 'Old', 'mobile', 0, 1, 1);
    ih.run(user.id, hour0 - 89 * D, 'com.new', 'New', 'mobile', 0, 1, 1);
    const id = api.db.prepare("INSERT INTO usage_daily (user_id, day, package_name, net, label, fg_bytes, bg_bytes) VALUES (?,?,?,?,?,?,?)");
    id.run(user.id, '2020-01-01', 'com.old', 'mobile', 'Old', 1, 1);
    id.run(user.id, '2026-01-01', 'com.new', 'mobile', 'New', 1, 1);
    const r = purgeOldUsage(api.db, now);
    assert.deepEqual(r, { hourly: 1, daily: 1 });
    assert.equal((api.db.prepare('SELECT COUNT(*) AS n FROM usage_hourly').get() as { n: number }).n, 1);
    assert.equal((api.db.prepare('SELECT COUNT(*) AS n FROM usage_daily').get() as { n: number }).n, 1);

    // via POST: primeira chamada do dia limpa; a seguinte (mesmo dia) não
    ih.run(user.id, hour0 - 100 * D, 'com.old2', 'Old2', 'mobile', 0, 1, 1);
    const body = { buckets: [{ hour: hour0 - H, packageName: 'com.z', label: 'Z', fgBytes: 1, bgBytes: 1 }] };
    await api.call('POST', '/v1/usage', { token, body });
    assert.equal((api.db.prepare("SELECT COUNT(*) AS n FROM usage_hourly WHERE package_name = 'com.old2'").get() as { n: number }).n, 0);
    ih.run(user.id, hour0 - 101 * D, 'com.old3', 'Old3', 'mobile', 0, 1, 1);
    await api.call('POST', '/v1/usage', { token, body });
    assert.equal((api.db.prepare("SELECT COUNT(*) AS n FROM usage_hourly WHERE package_name = 'com.old3'").get() as { n: number }).n, 1, 'no máximo 1x/dia');
    maybePurgeOldUsage(api.db, now); // mesmo dia: nada
    assert.equal((api.db.prepare("SELECT COUNT(*) AS n FROM usage_hourly WHERE package_name = 'com.old3'").get() as { n: number }).n, 1);
    maybePurgeOldUsage(api.db, now + D); // dia seguinte
    assert.equal((api.db.prepare("SELECT COUNT(*) AS n FROM usage_hourly WHERE package_name = 'com.old3'").get() as { n: number }).n, 0);
  } finally {
    await api.close();
  }
});
