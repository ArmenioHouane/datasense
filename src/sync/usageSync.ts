import type { Api } from '../api/endpoints.ts';
import type { UsageBucket } from '../api/types.ts';

const H = 3_600_000;
const D = 24 * H;

/** Fonte de consumo por app e por hora (módulo nativo `DataSenseNative.getHourlyByApp`). */
export type UsageSource = { hourlyByApp(from: number, to: number): Promise<UsageBucket[]> };
export type Cursor = { load(): Promise<number | null>; save(lastHour: number): Promise<void> };

export type SyncUsageOptions = {
  /** Id estável da instalação: o servidor guarda o consumo por dispositivo e soma-os (vários telemóveis na mesma conta). */
  deviceId?: string;
  /** Máximo de horas por pedido (2000 na rede; menos no modo local, para não bloquear a interface). */
  chunk?: number;
  /** Cede a vez ao resto da app entre pedidos. Por omissão: `setTimeout(0)`. */
  yieldFn?: () => Promise<void>;
};

const defaultYield = () => new Promise<void>((r) => setTimeout(r, 0));

/** Resumo barato do que foi enviado (para detetar reenvios idênticos com servidores que ainda não devolvem `changed`). */
function digest(buckets: { hour: number; packageName: string; net?: string; sim?: number; fgBytes: number; bgBytes: number }[]): string {
  let h = 5381;
  let h2 = 52711;
  for (const b of buckets) {
    const s = `${b.hour}|${b.packageName}|${b.net ?? ''}|${b.sim ?? ''}|${b.fgBytes}|${b.bgBytes};`;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h = (Math.imul(h, 33) ^ c) >>> 0;
      h2 = (Math.imul(h2, 31) + c) >>> 0;
    }
  }
  return `${buckets.length}:${h.toString(16)}${h2.toString(16)}`;
}
let lastDigest: string | null = null;

/** Testes: esquece o resumo do último envio. */
export function resetUsageDigest() {
  lastDigest = null;
}

/**
 * Envia o consumo medido desde o último envio. Reenvia sempre as 3 últimas horas
 * (o Android ainda atualiza o bloco corrente) — o servidor substitui, não duplica.
 * Primeiro envio: últimos 30 dias.
 * `changed`: houve horas novas ou com valores diferentes (só então os ecrãs precisam de recarregar).
 */
export async function syncUsage(api: Api, source: UsageSource, cursor: Cursor, now = Date.now(), opts: SyncUsageOptions = {}): Promise<{ sent: number; changed: boolean; from: number; to: number }> {
  const to = Math.floor(now / H) * H + H;
  const last = await cursor.load();
  const from = Math.max(last == null ? to - 30 * D : last - 3 * H, to - 30 * D);
  const buckets = (await source.hourlyByApp(from, to))
    .filter((b) => b.hour >= from && b.hour < to && b.hour % H === 0 && b.hour <= now && b.fgBytes + b.bgBytes > 0)
    .map((b) => ({ ...b, fgBytes: Math.round(b.fgBytes), bgBytes: Math.round(b.bgBytes), label: b.label.slice(0, 120), packageName: b.packageName.slice(0, 200) }));
  const size = Math.max(1, opts.chunk ?? 2000);
  const pause = opts.yieldFn ?? defaultYield;
  const sig = digest(buckets);
  let sent = 0;
  let serverSaid: boolean | undefined;
  for (let i = 0; i < buckets.length; i += size) {
    if (i) await pause();
    const chunk = buckets.slice(i, i + size);
    const r = await api.usage.upload(chunk, opts.deviceId);
    sent += r.accepted;
    if (r.changed !== undefined) serverSaid = (serverSaid ?? false) || r.changed;
  }
  // Servidor sem `changed`: compara com o último envio (reenvio idêntico = nada de novo).
  const changed = serverSaid ?? sig !== lastDigest;
  if (buckets.length) lastDigest = sig;
  const maxHour = buckets.reduce((m, b) => Math.max(m, b.hour), last ?? 0);
  if (maxHour) await cursor.save(maxHour);
  return { sent, changed, from, to };
}
