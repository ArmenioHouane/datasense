import { createClient } from '../api/client';
import { endpoints } from '../api/endpoints';
import { createOutbox } from '../sync/outbox';
import { outboxStorage, secureTokenStore } from './storage';

import { getApiUrl } from './server';

let onExpired: () => void = () => undefined;
export function setSessionExpiredHandler(fn: () => void) {
  onExpired = fn;
}

export const client = createClient({ baseUrl: getApiUrl, tokens: secureTokenStore, onSessionExpired: () => onExpired() });
export const api = endpoints(client);
export const outbox = createOutbox(api, outboxStorage);
