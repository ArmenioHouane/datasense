/**
 * A partir das SMS da caixa de entrada, encontra pacotes por registar e saldos por atualizar.
 * Função pura (testada à parte); o store `sms` trata da leitura, permissões e ações.
 */
import type { OperatorId, PackageRecord } from '../api/types';
import { analyzeSms, looksLikeOperatorSms, type CatalogLike, type SmsAnalysis } from './parse';

export type InboxMessage = { id: number; sender: string | null; body: string; date: number };

export type Detection = {
  /** Chave estável (remetente + data) — usada para “já tratado” e como chave de idempotência. */
  key: string;
  sms: InboxMessage;
  analysis: SmsAnalysis;
  kind: 'activation' | 'balance';
  packageId: string | null;
  candidates: string[];
  activatedAt: number;
  /** Saldo (SMS de saldo), em GB. */
  remainingGb: number | null;
  /** Registo a atualizar (SMS de saldo). */
  recordId: string | null;
};

export const smsKey = (m: Pick<InboxMessage, 'sender' | 'date'>) => `sms:${(m.sender ?? '?').toLowerCase().replace(/[^a-z0-9]/g, '')}:${m.date}`;

const MATCH_WINDOW = 20 * 60_000;

export function buildDetections(inbox: InboxMessage[], catalog: CatalogLike, records: PackageRecord[], opts: { handled: Set<string>; operator: OperatorId | null; now: number; maxAgeDays?: number }): Detection[] {
  const since = opts.now - (opts.maxAgeDays ?? 30) * 86_400_000;
  const out: Detection[] = [];
  const balanceFor = new Set<string>();
  const live = records.filter((r) => r.status !== 'replaced');
  const pkgOp = new Map(catalog.packages.map((p) => [p.id, p.operator]));

  for (const sms of [...inbox].sort((a, b) => b.date - a.date)) {
    if (sms.date < since) continue;
    const key = smsKey(sms);
    const handled = opts.handled.has(key);
    if (!looksLikeOperatorSms(sms, catalog.operators)) continue;
    const a = analyzeSms({ body: sms.body, sender: sms.sender, date: sms.date }, catalog, { defaultOperator: opts.operator, now: opts.now });

    if (a.kind === 'activation' && (a.packageId || a.candidates.length)) {
      if (handled) continue;
      const at = a.activatedAt ?? sms.date;
      const ids = a.packageId ? [a.packageId] : a.candidates;
      // Já registado (pela app, à mão ou por outra SMS): mesmo pacote e hora próxima.
      const registered = live.some((r) => ids.includes(r.packageId) && Math.abs(r.activatedAt - at) <= MATCH_WINDOW);
      if (registered) continue;
      // Duas SMS da mesma ativação (ex.: confirmação + boas-vindas): fica a mais antiga (hora real da ativação).
      const dup = out.findIndex((d) => d.kind === 'activation' && d.packageId === a.packageId && Math.abs(d.activatedAt - at) <= MATCH_WINDOW);
      if (dup >= 0) {
        if (at < out[dup]!.activatedAt) out[dup] = { key, sms, analysis: a, kind: 'activation', packageId: a.packageId, candidates: a.candidates, activatedAt: at, remainingGb: null, recordId: null };
        continue;
      }
      out.push({ key, sms, analysis: a, kind: 'activation', packageId: a.packageId, candidates: a.candidates, activatedAt: at, remainingGb: null, recordId: null });
    } else if (a.kind === 'balance' && a.remainingMb != null) {
      const op = a.operator ?? opts.operator;
      const active = live.filter((r) => r.status === 'active' && r.activatedAt <= sms.date && (r.expiresAt == null || r.expiresAt > sms.date));
      const target =
        (a.packageId && active.find((r) => r.packageId === a.packageId)) ||
        (() => {
          const sameOp = active.filter((r) => pkgOp.get(r.packageId) === op);
          return sameOp.length === 1 ? sameOp[0] : null;
        })();
      // Só a SMS de saldo mais recente de cada pacote conta (as anteriores estão desatualizadas).
      if (!target || balanceFor.has(target.id)) continue;
      balanceFor.add(target.id);
      if (handled) continue;
      out.push({ key, sms, analysis: a, kind: 'balance', packageId: target.packageId, candidates: [], activatedAt: sms.date, remainingGb: Math.round((a.remainingMb / 1024) * 1000) / 1000, recordId: target.id });
    }
  }
  return out.slice(0, 10);
}
