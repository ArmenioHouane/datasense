/**
 * A partir das SMS da caixa de entrada, encontra pacotes por registar e saldos por atualizar.
 * Função pura (testada à parte); o store `sms` trata da leitura, permissões e ações.
 */
import type { OperatorId, PackageRecord } from '../api/types';
import { analyzeSms, looksLikeOperatorSms, norm, type CatalogLike, type SmsAnalysis } from './parse';
import { safeSender, sanitizeSms } from './sanitize';
import { expiresAt } from '../domain/format';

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
  /** Valor realmente cobrado segundo a SMS (ativação); null se a SMS não o diz. */
  chargedMt: number | null;
};

/** Cache de análises por chave de SMS: cada SMS é interpretada uma só vez por leitura (null = não é de operadora). */
export type AnalysisCache = Map<string, SmsAnalysis | null>;

type Opts = { handled: Set<string>; operator: OperatorId | null; now: number; maxAgeDays?: number; cache?: AnalysisCache };

function analyzed(sms: InboxMessage, key: string, catalog: CatalogLike, opts: Opts): SmsAnalysis | null {
  const hit = opts.cache?.get(key);
  if (hit !== undefined) return hit;
  const a = looksLikeOperatorSms(sms, catalog.operators) ? analyzeSms({ body: sms.body, sender: sms.sender, date: sms.date }, catalog, { defaultOperator: opts.operator, now: opts.now }) : null;
  opts.cache?.set(key, a);
  return a;
}

export const smsKey = (m: Pick<InboxMessage, 'sender' | 'date'>) => `sms:${(m.sender ?? '?').toLowerCase().replace(/[^a-z0-9]/g, '')}:${m.date}`;

const MATCH_WINDOW = 20 * 60_000;

export function buildDetections(inbox: InboxMessage[], catalog: CatalogLike, records: PackageRecord[], opts: Opts): Detection[] {
  const since = opts.now - (opts.maxAgeDays ?? 30) * 86_400_000;
  const out: Detection[] = [];
  const balanceFor = new Set<string>();
  const live = records.filter((r) => r.status !== 'replaced');
  const pkgOp = new Map(catalog.packages.map((p) => [p.id, p.operator]));

  for (const sms of [...inbox].sort((a, b) => b.date - a.date)) {
    if (sms.date < since) continue;
    const key = smsKey(sms);
    const handled = opts.handled.has(key);
    const a = analyzed(sms, key, catalog, opts);
    if (!a) continue;

    if (a.kind === 'activation' && (a.packageId || a.candidates.length)) {
      if (handled) continue;
      const at = a.activatedAt ?? sms.date;
      const ids = a.packageId ? [a.packageId] : a.candidates;
      // Pacote antigo: se já passou a validade (a da SMS ou a do catálogo), não há nada para registar.
      const byId = new Map(catalog.packages.map((p) => [p.id, p]));
      const end = a.validUntil;
      const lapsed = (id: string) => {
        const p = byId.get(id);
        const e = end ?? (p ? expiresAt(p, at) : null);
        return e != null && e <= opts.now;
      };
      if (ids.every(lapsed)) continue;
      // Já registado (pela app, à mão ou por outra SMS): mesmo pacote e hora próxima.
      const registered = live.some((r) => ids.includes(r.packageId) && Math.abs(r.activatedAt - at) <= MATCH_WINDOW);
      if (registered) continue;
      // Duas SMS da mesma ativação (ex.: confirmação + boas-vindas): fica a mais antiga (hora real da ativação).
      const dup = out.findIndex((d) => d.kind === 'activation' && d.packageId === a.packageId && Math.abs(d.activatedAt - at) <= MATCH_WINDOW);
      if (dup >= 0) {
        if (at < out[dup]!.activatedAt) out[dup] = { key, sms, analysis: a, kind: 'activation', packageId: a.packageId, candidates: a.candidates, activatedAt: at, remainingGb: null, recordId: null, chargedMt: a.chargedMt };
        continue;
      }
      out.push({ key, sms, analysis: a, kind: 'activation', packageId: a.packageId, candidates: a.candidates, activatedAt: at, remainingGb: null, recordId: null, chargedMt: a.chargedMt });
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
      out.push({ key, sms, analysis: a, kind: 'balance', packageId: target.packageId, candidates: [], activatedAt: sms.date, remainingGb: Math.round((a.remainingMb / 1024) * 1000) / 1000, recordId: target.id, chargedMt: null });
    }
  }
  return out.slice(0, 10);
}

/** SMS que parecem ser de uma operadora mas que a app não soube interpretar (já com o texto limpo de dados pessoais). */
export type Unrecognized = {
  key: string;
  sender: string | null;
  date: number;
  /** Texto sem números, códigos nem nomes (ver sanitizeSms). */
  body: string;
  reason: 'sem_tipo' | 'sem_pacote' | 'sem_saldo';
};

export const MAX_UNRECOGNIZED = 30;

/**
 * Das SMS de operadora, as que trazem volumes mas o leitor não percebeu: sem tipo reconhecido, ativação sem pacote
 * ou saldo sem valor. Publicidade e mensagens financeiras ficam de fora. É a matéria-prima para melhorar o leitor
 * (exportação de diagnóstico) e para o pedido de ajuda à IA.
 */
export function findUnrecognized(inbox: InboxMessage[], catalog: CatalogLike, detections: Detection[], opts: Opts): Unrecognized[] {
  const since = opts.now - (opts.maxAgeDays ?? 30) * 86_400_000;
  const seen = new Set(detections.map((d) => d.key));
  const out: Unrecognized[] = [];
  for (const sms of [...inbox].sort((a, b) => b.date - a.date)) {
    if (out.length >= MAX_UNRECOGNIZED) break;
    if (sms.date < since) continue;
    const key = smsKey(sms);
    if (seen.has(key) || opts.handled.has(key)) continue;
    const a = analyzed(sms, key, catalog, opts);
    if (!a) continue;
    if (a.reasons.includes('publicidade') || a.reasons.includes('mensagem financeira')) continue;
    let reason: Unrecognized['reason'] | null = null;
    if (a.kind === 'other' && /\d\s?(gb|mb|kb)\b/.test(norm(sms.body))) reason = 'sem_tipo';
    else if (a.kind === 'activation' && !a.packageId && !a.candidates.length) reason = 'sem_pacote';
    else if (a.kind === 'balance' && a.remainingMb == null) reason = 'sem_saldo';
    if (!reason) continue;
    out.push({ key, sender: safeSender(sms.sender), date: sms.date, body: sanitizeSms(sms.body), reason });
  }
  return out;
}
