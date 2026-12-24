import { api } from '../api';
import type { HistoryAccess } from '../call/history';
import type { RelayTransport } from './sender-keys';

/** The key-exchange relay of one meeting through the API, as a member (session token) or an admitted guest (guest token). */
export function relayFor(a: HistoryAccess): RelayTransport {
  const g = a.guestToken;
  return {
    putHello: (payload) => (g ? api.guestE2eeHello(g, payload) : a.getToken().then((tk) => api.e2eeHello(tk, a.code, payload))),
    putKeys: (items) => (g ? api.guestE2eeKeys(g, items) : a.getToken().then((tk) => api.e2eeKeys(tk, a.code, items))),
    fetch: (since) => (g ? api.guestE2eeState(g, since) : a.getToken().then((tk) => api.e2eeState(tk, a.code, since))),
  };
}
