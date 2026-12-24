// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeOrg, bindOrgToUser, holdOrg, needsOrgHeader, releaseOrg, setActiveOrg } from './org';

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

  it('stays with the meeting while this tab is in one, whatever another tab chooses', () => {
    setActiveOrg('acme-team');
    holdOrg();
    localStorage.setItem('davra.org', 'other-team'); // another tab
    expect(activeOrg()).toBe('acme-team');
    releaseOrg();
    expect(activeOrg()).toBe('other-team');
    holdOrg(null); // a meeting of the home organisation
    expect(activeOrg()).toBeNull();
    setActiveOrg('acme-team'); // chosen in this tab: wins
    expect(activeOrg()).toBe('acme-team');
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
