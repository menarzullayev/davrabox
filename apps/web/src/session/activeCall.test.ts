import { describe, expect, it } from 'vitest';
import { ACTIVE_CALL_TTL_MS, clearActiveCall, loadActiveCall, patchActiveCall, saveActiveCall } from './activeCall';

function mem(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}
const T0 = 1_800_000_000_000;
const CODE = '57918502009';

describe('active call marker', () => {
  it('round-trips a member call with the call-screen fields', () => {
    const s = mem();
    saveActiveCall({ role: 'member', stage: 'call', code: CODE, pass: 'secret1', mic: false, cam: true }, () => T0, s);
    patchActiveCall({ panel: 'chat', pin: 'user-1' }, s, () => T0);
    expect(loadActiveCall(() => T0 + 1000, s)).toMatchObject({ v: 1, role: 'member', stage: 'call', code: CODE, pass: 'secret1', mic: false, cam: true, panel: 'chat', pin: 'user-1' });
  });

  it('a later save of the same call keeps the panel and the pin the call screen wrote', () => {
    const s = mem();
    saveActiveCall({ role: 'member', stage: 'call', code: CODE }, () => T0, s);
    patchActiveCall({ mic: true, cam: false, panel: 'people', pin: 'p' }, s, () => T0);
    saveActiveCall({ role: 'member', stage: 'call', code: CODE, mic: true, cam: true }, () => T0, s);
    expect(loadActiveCall(() => T0, s)).toMatchObject({ mic: true, cam: true, panel: 'people', pin: 'p' });
  });

  it('another call does not inherit the previous call-screen fields', () => {
    const s = mem();
    saveActiveCall({ role: 'member', stage: 'call', code: CODE }, () => T0, s);
    patchActiveCall({ panel: 'chat', pin: 'p' }, s, () => T0);
    saveActiveCall({ role: 'member', stage: 'prejoin', code: '12345678901' }, () => T0, s);
    expect(loadActiveCall(() => T0, s)).toMatchObject({ code: '12345678901', panel: null, pin: null });
  });

  it('is ignored after the time limit and removed', () => {
    const s = mem();
    saveActiveCall({ role: 'member', stage: 'call', code: CODE }, () => T0, s);
    expect(loadActiveCall(() => T0 + ACTIVE_CALL_TTL_MS + 1, s)).toBeNull();
    expect(s.getItem('davra.active')).toBeNull();
  });

  it.each([
    ['another format version', { v: 2 }],
    ['a code that is not digits', { code: 'abc' }],
    ['an unknown role', { role: 'admin' }],
    ['an unknown stage', { stage: 'lobby' }],
    ['a time in the future', { at: T0 + 10 * 60_000 }],
  ])('drops a marker with %s', (_n, patch) => {
    const s = mem();
    s.setItem('davra.active', JSON.stringify({ v: 1, at: T0, role: 'member', stage: 'call', code: CODE, ...patch }));
    expect(loadActiveCall(() => T0, s)).toBeNull();
  });

  it('a guest marker without the guest token is dropped', () => {
    const s = mem();
    s.setItem('davra.active', JSON.stringify({ v: 1, at: T0, role: 'guest', stage: 'call', code: CODE, requestId: 'r' }));
    expect(loadActiveCall(() => T0, s)).toBeNull();
  });

  it('keeps a guest token and request id, ignores an unknown panel name, survives broken JSON', () => {
    const s = mem();
    saveActiveCall({ role: 'guest', stage: 'waiting', code: CODE, requestId: 'req-1', guestToken: 'tok' }, () => T0, s);
    expect(loadActiveCall(() => T0, s)).toMatchObject({ role: 'guest', requestId: 'req-1', guestToken: 'tok' });
    s.setItem('davra.active', JSON.stringify({ v: 1, at: T0, role: 'member', stage: 'call', code: CODE, panel: 'evil', pin: '' }));
    expect(loadActiveCall(() => T0, s)).toMatchObject({ panel: null, pin: null });
    s.setItem('davra.active', '{not json');
    expect(loadActiveCall(() => T0, s)).toBeNull();
  });

  it('clear removes it, and a patch without a marker does nothing', () => {
    const s = mem();
    patchActiveCall({ mic: true }, s, () => T0);
    expect(s.getItem('davra.active')).toBeNull();
    saveActiveCall({ role: 'member', stage: 'call', code: CODE }, () => T0, s);
    clearActiveCall(s);
    expect(loadActiveCall(() => T0, s)).toBeNull();
  });
});
