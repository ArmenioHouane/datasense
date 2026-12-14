/**
 * Camada 2 (opcional, com consentimento): quando o leitor local não percebe uma SMS, pede-se à IA do relay que
 * extraia os campos de um texto JÁ LIMPO (sem números, códigos nem nomes — ver sanitizeSms).
 *
 * A IA só devolve campos. Quem decide o pacote continua a ser o leitor local, que recebe uma frase normalizada
 * construída a partir desses campos e a cruza com o catálogo. O utilizador confirma sempre.
 */
import type { OperatorId } from '../api/types';
import type { InboxMessage } from './detect';
import type { Unrecognized } from './detect';

export type AiFields = {
  kind: 'activation' | 'balance' | 'other';
  packageName: string | null;
  volumeMb: number | null;
  bonusMb: number | null;
  priceMt: number | null;
  validityDays: number | null;
  validityHours: number | null;
  remainingMb: number | null;
};

const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? v : null);

/** Valida a resposta do relay; qualquer campo fora do esperado vira null (nunca se confia no que vem de um modelo). */
export function parseAiFields(raw: unknown): AiFields | null {
  if (raw === null || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const kind = o.kind === 'activation' || o.kind === 'balance' ? o.kind : 'other';
  const name = typeof o.packageName === 'string' ? o.packageName.trim().slice(0, 60) : '';
  return {
    kind,
    packageName: name || null,
    volumeMb: num(o.volumeMb, 2_000_000),
    bonusMb: num(o.bonusMb, 2_000_000),
    priceMt: num(o.priceMt, 100_000),
    validityDays: num(o.validityDays, 400),
    validityHours: num(o.validityHours, 24 * 400),
    remainingMb: num(o.remainingMb, 2_000_000),
  };
}

/** Frase normalizada que o leitor local entende, a partir dos campos extraídos. null se a IA não encontrou nada útil. */
export function toSyntheticSms(f: AiFields): string | null {
  if (f.kind === 'balance' && f.remainingMb) return `O teu saldo de dados é ${f.remainingMb}MB.`;
  if (f.kind !== 'activation' || !f.volumeMb) return null;
  const parts = [`${f.packageName ?? 'Pacote'} ativado com sucesso.`, `${f.volumeMb}MB`];
  if (f.bonusMb) parts.push(`+ bónus ${f.bonusMb}MB`);
  if (f.validityDays) parts.push(`válidos ${f.validityDays} dias.`);
  else if (f.validityHours) parts.push(`válidos ${f.validityHours} horas.`);
  if (f.priceMt) parts.push(`Preço ${f.priceMt}MT.`);
  return parts.join(' ');
}

/** SMS "normalizada" com a mesma chave (remetente + data) da original: confirmar continua a ser idempotente. */
export function syntheticInbox(u: Unrecognized, f: AiFields, id: number): InboxMessage | null {
  const body = toSyntheticSms(f);
  return body ? { id, sender: u.sender ?? 'Operadora', body, date: u.date } : null;
}

export type AssistTransport = (body: { text: string; operator: OperatorId | null }) => Promise<unknown>;
