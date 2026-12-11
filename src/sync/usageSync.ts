import type { Api } from '../api/endpoints.ts';
import type { UsageBucket } from '../api/types.ts';

const H = 3_600_000;
const D = 24 * H;

/** Fonte de consumo por app e por hora (módulo nativo `DataSenseNative.getHourlyByApp`). */
export type UsageSource = { hourlyByApp(from: number, to: number): Promise<UsageBucket[]> };
export type Cursor = { load(): Promise<number | null>; save(lastHour: number): Promise<void> };

/**
 * Envia o consumo medido desde o último envio. Reenvia sempre as 3 últimas horas
 * (o Android ainda atualiza o bloco corrente) — o servidor substitui, não duplica.
 * Primeiro envio: últimos 30 dias.
 */
export async function syncUsage(api: Api, source: UsageSource, cursor: Cursor, now = Date.now()): Promise<{ sent: number; from: number; to: number }> {
  const to = Math.floor(now / H) * H + H;
  const last = await cursor.load();
  const from = Math.max(last == null ? to - 30 * D : last - 3 * H, to - 30 * D);
  const buckets = (await source.hourlyByApp(from, to))
    .filter((b) => b.hour >= from && b.hour < to && b.hour % H === 0 && b.hour <= now && b.fgBytes + b.bgBytes > 0)
    .map((b) => ({ ...b, fgBytes: Math.round(b.fgBytes), bgBytes: Math.round(b.bgBytes), label: b.label.slice(0, 120), packageName: b.packageName.slice(0, 200) }));
  let sent = 0;
  for (let i = 0; i < buckets.length; i += 2000) {
    const chunk = buckets.slice(i, i + 2000);
    const r = await api.usage.upload(chunk);
    sent += r.accepted;
  }
  const maxHour = buckets.reduce((m, b) => Math.max(m, b.hour), last ?? 0);
  if (maxHour) await cursor.save(maxHour);
  return { sent, from, to };
}
