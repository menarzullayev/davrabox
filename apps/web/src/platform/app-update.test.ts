import { describe, expect, it, vi } from 'vitest';
import { REPO_URL } from '../landing/menu';
import { newerApp } from './AppUpdate';

const item = { platform: 'android', url: '/downloads/app.apk', file: 'app.apk', size: 1000, sha256: 'a'.repeat(64), version: '0.1.0', commit: 'abcdef1', runUrl: `${REPO_URL}/actions/runs/1`, builtAt: '2026-12-25T00:00:00Z' };
const shell = (build: string) => ({ Capacitor: { Plugins: { App: { getInfo: async () => ({ build }) } } } });
const list = (o: object) => vi.fn(async () => new Response(JSON.stringify({ items: [{ ...item, ...o }] }))) as unknown as typeof fetch;

describe('a newer Android app', () => {
  it('is offered only when its build number is higher than the installed one', async () => {
    expect(await newerApp(shell('40'), list({ build: 41 }))).toEqual({ build: 41, url: '/downloads/app.apk' });
    expect(await newerApp(shell('41'), list({ build: 41 }))).toBeNull();
  });
  it('is not guessed: a list without build numbers, an app that does not say its own, no connection', async () => {
    expect(await newerApp(shell('40'), list({}))).toBeNull();
    expect(await newerApp({}, list({ build: 41 }))).toBeNull();
    expect(await newerApp(shell('40'), vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch)).toBeNull();
  });
});
