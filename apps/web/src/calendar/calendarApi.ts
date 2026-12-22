import { json } from '../http';
import type { Lang } from '../i18n';
import type { CalProvider, EventBody } from './logic';

export interface ProviderStatus {
  provider: CalProvider;
  configured: boolean;
  connected: boolean;
}

const call = <T>(token: string, path: string, init?: { method?: string; body?: unknown; json?: boolean }) =>
  json<T>(path, { method: init?.method, body: init?.body, token, headers: init?.json ? { Accept: 'application/json' } : undefined });

const enc = encodeURIComponent;

export interface CalendarApi {
  status: (token: string) => Promise<ProviderStatus[]>;
  /** The provider's consent page URL; the caller navigates to it (a fetch cannot follow the 302 with the bearer token). */
  start: (token: string, provider: CalProvider) => Promise<{ url: string }>;
  disconnect: (token: string, provider: CalProvider) => Promise<{ disconnected: boolean }>;
  /** `lang` is the language the event's description is written in (the UI language). */
  createEvent: (token: string, code: string, body: EventBody & { lang?: Lang }) => Promise<{ eventUrl: string }>;
}

export const calendarApi: CalendarApi = {
  status: (token) => call(token, '/v1/calendar'),
  start: (token, provider) => call(token, `/v1/calendar/${enc(provider)}/start`, { json: true }),
  disconnect: (token, provider) => call(token, `/v1/calendar/${enc(provider)}`, { method: 'DELETE' }),
  createEvent: (token, code, body) => call(token, `/v1/meetings/${enc(code)}/calendar-event`, { method: 'POST', body }),
};
