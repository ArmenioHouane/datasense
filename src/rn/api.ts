import { createClient } from '../api/client';
import { endpoints } from '../api/endpoints';
import { createOutbox } from '../sync/outbox';
import { outboxStorage, secureTokenStore } from './storage';

import { getApiUrl, isLocalUrl } from './server';

let onExpired: () => void = () => undefined;
export function setSessionExpiredHandler(fn: () => void) {
  onExpired = fn;
}

/** `local://…` é respondido pela API embutida na app; o resto vai para a rede. (Importação tardia: só carrega o SQLite quando é preciso.) */
const routedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (isLocalUrl(url)) {
    const { localFetch } = await import('../local/runtime');
    return localFetch(url, init);
  }
  return globalThis.fetch(input, init);
};

export const client = createClient({ baseUrl: getApiUrl, tokens: secureTokenStore, onSessionExpired: () => onExpired(), fetchImpl: routedFetch });
export const api = endpoints(client);
export const outbox = createOutbox(api, outboxStorage);
