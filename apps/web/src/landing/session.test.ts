import { describe, expect, it } from 'vitest';
import { hasLiveSession } from './session';

const store = (entries: Record<string, string>) => ({
  get length() {
    return Object.keys(entries).length;
  },
  key: (i: number) => Object.keys(entries)[i] ?? null,
  getItem: (k: string) => entries[k] ?? null,
});
const NOW = Date.parse('2026-12-02T10:00:00Z');
const user = (over: Record<string, unknown> = {}) => JSON.stringify({ access_token: 'x', expires_at: NOW / 1000 + 600, ...over });
const KEY = 'oidc.user:https://h/auth/realms/r:c';

describe('hasLiveSession', () => {
  it('is true for a stored, unexpired sign-in', () => expect(hasLiveSession(store({ [KEY]: user() }), NOW)).toBe(true));
  it('is false for an expired one', () => expect(hasLiveSession(store({ [KEY]: user({ expires_at: NOW / 1000 - 1 }) }), NOW)).toBe(false));
  it.each([
    ['no storage', null],
    ['empty storage', store({})],
    ['an unrelated key', store({ lang: 'en' })],
    ['broken JSON', store({ [KEY]: '{oops' })],
    ['a user without a token', store({ [KEY]: JSON.stringify({ expires_at: NOW / 1000 + 600 }) })],
    ['a user without an expiry', store({ [KEY]: JSON.stringify({ access_token: 'x' }) })],
  ])('is false for %s', (_n, s) => expect(hasLiveSession(s, NOW)).toBe(false));
});
