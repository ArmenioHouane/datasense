import { client } from './api';
import { getApiUrl, isLocalUrl } from './server';
import { assistantRelayUrl, installId } from './assistant';
import { directKey, directSmsAssist } from '../assistant/direct';
import { buildUrl } from '../api/client';
import type { AssistTransport } from '../sms/assist';

/** Pedido único (sem streaming) ao relay: POST /v1/sms/assist com o texto JÁ limpo. Só corre por toque do utilizador. */
export const callSmsAssist: AssistTransport = async (body) => {
  if (directKey()) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 60_000);
    try {
      return await directSmsAssist(body, ac.signal);
    } finally {
      clearTimeout(timer);
    }
  }
  const local = isLocalUrl(getApiUrl());
  const base = local ? assistantRelayUrl() : client.baseUrl();
  if (!base) throw Object.assign(new Error('Sem relay configurado'), { code: 'NO_RELAY' });
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (local) headers['x-install-id'] = await installId();
  else headers.authorization = `Bearer ${await client.accessToken()}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 40_000);
  try {
    const res = await globalThis.fetch(buildUrl(base, '/v1/sms/assist'), { method: 'POST', headers, body: JSON.stringify(body), signal: ac.signal });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'HTTP', status: res.status });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
};
