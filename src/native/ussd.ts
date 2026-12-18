import type { OperatorId } from '../api/types';
import { extractVolumes } from '../sms/parse';

/**
 * Menu principal USSD de cada operadora (usado para ATIVAR pacotes). A app não consulta saldo por USSD:
 * o saldo de dados vem das SMS da operadora, ou é colado/escrito pelo utilizador.
 */
export const USSD: Record<OperatorId, { menu: string }> = {
  vodacom: { menu: '*111#' },
  movitel: { menu: '*155#' },
  tmcel: { menu: '*123#' },
};

export type UssdBalance = { gb: number; validUntil: { day: number; month: number; year: number | null; hour: number | null; minute: number | null } | null };

/** Extrai o saldo de dados de uma SMS/texto colado (soma bónus; ignora MT e minutos). */
export function parseUssdBalance(text: string): UssdBalance | null {
  // Mesma leitura de volumes que as SMS: GB/MB/KB/bytes, milhares e vírgula decimal.
  const vols = extractVolumes(text);
  const found = vols.length > 0;
  const gb = vols.reduce((sum, v) => sum + v.mb / 1024, 0);
  if (!found) return null;
  const d = text.match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?:\s*(?:às|as|a)?\s*(\d{1,2})[:h](\d{2}))?/i);
  const validUntil = d ? { day: +d[1]!, month: +d[2]!, year: d[3] ? (d[3].length === 2 ? 2000 + +d[3] : +d[3]) : null, hour: d[4] ? +d[4] : null, minute: d[5] ? +d[5] : null } : null;
  return { gb: Math.round(gb * 1000) / 1000, validUntil };
}
