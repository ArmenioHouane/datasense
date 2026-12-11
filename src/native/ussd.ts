import type { OperatorId } from '../api/types';

/**
 * Códigos USSD. `balance`: código de consulta direta de saldo de dados (resposta única) — A CONFIRMAR
 * com cada operadora. Enquanto for null, a app abre o marcador com o menu e o utilizador cola a resposta.
 */
export const USSD: Record<OperatorId, { menu: string; balance: string | null }> = {
  // Vodacom: *111# › 5 Internet. Tmcel NetGiro: *123# › 2 NetGiro › Saldo da Conta (menus — abre o marcador).
  vodacom: { menu: '*111#', balance: null },
  movitel: { menu: '*155#', balance: null },
  tmcel: { menu: '*123#', balance: null },
};

export type UssdBalance = { gb: number; validUntil: { day: number; month: number; year: number | null; hour: number | null; minute: number | null } | null };

/** Extrai o saldo de dados de uma resposta USSD/SMS (soma bónus; ignora MT e minutos). */
export function parseUssdBalance(text: string): UssdBalance | null {
  const re = /(\d+(?:[.,]\d+)?)\s?(GB|MB|KB)\b/gi;
  let gb = 0;
  let found = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const v = parseFloat(m[1]!.replace(',', '.'));
    const unit = m[2]!.toUpperCase();
    gb += unit === 'GB' ? v : unit === 'MB' ? v / 1024 : v / 1024 / 1024;
    found = true;
  }
  if (!found) return null;
  const d = text.match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?:\s*(?:às|as|a)?\s*(\d{1,2})[:h](\d{2}))?/i);
  const validUntil = d ? { day: +d[1]!, month: +d[2]!, year: d[3] ? (d[3].length === 2 ? 2000 + +d[3] : +d[3]) : null, hour: d[4] ? +d[4] : null, minute: d[5] ? +d[5] : null } : null;
  return { gb: Math.round(gb * 1000) / 1000, validUntil };
}
