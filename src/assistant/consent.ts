import { readJson, writeJson } from '../rn/storage';

/** v2: o texto do consentimento mudou (modelos de terceiros que podem registar perguntas); a v1 ignora-se. */
const KEY = 'ds.assistantConsent.v2';

/** null = ainda não respondeu; true/false = escolha do utilizador. */
export async function loadConsent(): Promise<boolean | null> {
  const v = await readJson<boolean>(KEY);
  return typeof v === 'boolean' ? v : null;
}
export const saveConsent = (v: boolean) => writeJson(KEY, v);
