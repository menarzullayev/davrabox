// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeOrg, bindOrgToUser, installOrgHeader, needsOrgHeader, setActiveOrg } from './org';

afterEach(() => localStorage.clear());

describe('active organisation', () => {
  it('belongs to the account that chose it: another account on this browser starts from its own', () => {
    setActiveOrg('acme-team');
    bindOrgToUser('user-a'); // first time: the choice stays with whoever is signed in now
    expect(activeOrg()).toBe('acme-team');
    bindOrgToUser('user-a');
    expect(activeOrg()).toBe('acme-team');
    bindOrgToUser('user-b');
    expect(activeOrg()).toBeNull();
    bindOrgToUser(undefined); // signed out: nothing changes
    expect(localStorage.getItem('davra.org.for')).toBe('user-b');
  });

  it('remembers a valid slug and ignores anything else', () => {
    expect(activeOrg()).toBeNull();
    setActiveOrg('acme-team');
    expect(activeOrg()).toBe('acme-team');
    localStorage.setItem('davra.org', 'Not A Slug!');
    expect(activeOrg()).toBeNull();
    setActiveOrg('bad slug');
    expect(localStorage.getItem('davra.org')).toBeNull();
    setActiveOrg('acme-team');
    setActiveOrg(null);
    expect(activeOrg()).toBeNull();
  });

  it('only signed-in API calls need the header (never guests, public pages or other paths)', () => {
    expect(needsOrgHeader('/api/v1/meetings', true)).toBe(true);
    expect(needsOrgHeader('/api/v1/meetings', false)).toBe(false);
    expect(needsOrgHeader('/api/v1/guest/history', true)).toBe(false);
    expect(needsOrgHeader('/api/v1/public/invitations/peek', true)).toBe(false);
    expect(needsOrgHeader('/auth/realms/x', true)).toBe(false);
  });
});

describe('installOrgHeader', () => {
  it('adds X-Org to signed-in calls of the chosen organisation, once, and leaves other calls alone', async () => {
    const seen: Array<Headers> = [];
    const fake = vi.fn(async (_i: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return new Response('{}');
    });
    window.fetch = fake as unknown as typeof fetch;
    installOrgHeader();
    installOrgHeader(); // idempotent: not wrapped twice
    await fetch('/api/v1/meetings', { headers: { Authorization: 'Bearer t' } });
    expect(seen[0]!.get('X-Org')).toBeNull(); // no organisation chosen yet
    setActiveOrg('acme-team');
    await fetch('/api/v1/meetings', { headers: { Authorization: 'Bearer t' } });
    await fetch('/api/v1/guest/history', { headers: { Authorization: 'Bearer g' } });
    await fetch('/api/v1/meetings');
    await fetch('/api/v1/meetings', { headers: { Authorization: 'Bearer t', 'X-Org': 'other' } });
    expect(seen.map((h) => h.get('X-Org'))).toEqual([null, 'acme-team', null, null, 'other']);
    expect(fake).toHaveBeenCalledTimes(5);
  });
});
