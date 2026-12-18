import { client } from './api';
import { getApiUrl, isLocalUrl } from './server';
import { readJson, writeJson } from './storage';
import { streamAssistant } from '../api/assistantStream';
import { buildUrl } from '../api/client';
import { directAssistantCall, directKey } from '../assistant/direct';
import { getInstallId, INSTALL_ID_KEY } from '../assistant/installId';
import type { AssistantCallbacks, AssistantRequest, AssistantResponse } from '../assistant/types';

/** Relay do assistente para o modo local (a API embutida não pode guardar a chave). Sem barra final; vazio = indisponível. */
export const assistantRelayUrl = () => (process.env.EXPO_PUBLIC_ASSISTANT_URL ?? '').trim().replace(/\/+$/, '');

/** Modo local sem relay configurado → o assistente fica indisponível (usa o “Perguntar” clássico). */
export const assistantReachable = () => directKey() !== '' || !isLocalUrl(getApiUrl()) || assistantRelayUrl() !== '';

/** Há um relay utilizável: API remota (não local) ou EXPO_PUBLIC_ASSISTANT_URL. O relay é preferido à chave embutida. */
export const relayAvailable = () => !isLocalUrl(getApiUrl()) || assistantRelayUrl() !== '';

export const installId = () => getInstallId({ read: () => readJson<string>(INSTALL_ID_KEY), write: (v) => writeJson(INSTALL_ID_KEY, v) });

/** `fetch` com corpo em stream: `expo/fetch` no telemóvel; em último caso, o global. */
async function streamingFetch(): Promise<typeof fetch> {
  try {
    const m = await import('expo/fetch');
    return m.fetch as unknown as typeof fetch;
  } catch {
    return (i, init) => globalThis.fetch(i, init);
  }
}

/** Chamada ao relay com streaming; devolve a resposta terminal (final | tool_use). */
export async function assistantCall(req: AssistantRequest, signal: AbortSignal, cb: AssistantCallbacks = {}): Promise<AssistantResponse> {
  // Relay preferido; a chave embutida (extraível do APK) só serve quando não há relay (dev/demo).
  if (directKey() && !relayAvailable()) return directAssistantCall(req, signal, cb);
  const local = isLocalUrl(getApiUrl());
  const base = local ? assistantRelayUrl() : client.baseUrl();
  let out = null as AssistantResponse | null;
  let used = '';
  await streamAssistant({
    url: buildUrl(base, '/v1/assistant'),
    body: req,
    headers: local
      ? async () => ({ 'x-install-id': await installId() })
      : async () => ({ authorization: `Bearer ${(used = await client.accessToken())}` }),
    retryHeaders: local ? undefined : async () => ({ authorization: `Bearer ${await client.accessToken(used)}` }),
    fetchImpl: await streamingFetch(),
    signal,
    onEvent: (e) => {
      if (e.type === 'meta') cb.onMeta?.(e.model);
      else if (e.type === 'delta') cb.onDelta?.(e.text);
      else out = e;
    },
  });
  if (!out) throw Object.assign(new Error('STREAM_CUT'), { code: 'STREAM_CUT', status: 0 });
  return out;
}
