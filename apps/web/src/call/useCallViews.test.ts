// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Participant } from 'livekit-client';
import { OPEN_POLICY } from './policy';
import { avatarOf, buildViews, subtitleOf, useStableViews, type ViewInput } from './useCallViews';

const p = (id: string, attributes: Record<string, string> = {}, name = id): Participant => ({ identity: id, name, attributes }) as unknown as Participant;
const input = (participants: Participant[], over: Partial<ViewInput> = {}): ViewInput => ({
  participants, lang: 'en', guest: false, manages: false, policy: OPEN_POLICY, livePerm: {}, guestsAllowed: false, hands: {}, myHand: false, reactions: {}, pinnedId: null, spotlightId: null, ...over,
});

describe('views from the roster', () => {
  it('job title and department come from the server-written attributes; a guest viewer sees none', () => {
    const list = [p('me'), p('a', { title: 'Engineer', dept: 'Platform' }), p('b', { title: 'Analyst' }), p('c')];
    const views = buildViews(input(list));
    expect(views.map((v) => v.subtitle)).toEqual([undefined, 'Engineer · Platform', 'Analyst', undefined]);
    expect(buildViews(input(list, { guest: true })).map((v) => v.subtitle)).toEqual([undefined, undefined, undefined, undefined]);
    expect(subtitleOf(undefined)).toBe('');
  });

  it('the co-host mark follows the role attribute, and the picture only a well-formed id', () => {
    const views = buildViews(input([p('me'), p('a', { role: 'cohost', avatar: 'f'.repeat(32) }), p('b', { avatar: 'https://evil.example/x.png' })]));
    expect(views.map((v) => v.isCohost)).toEqual([false, true, false]);
    expect(views.map((v) => v.avatarUrl)).toEqual([undefined, `/api/v1/avatars/${'f'.repeat(32)}`, undefined]);
    expect(avatarOf({ avatar: 'x' })).toBeNull();
  });

  it('the host side gets per-person permissions for everyone except themselves and other managers', () => {
    const views = buildViews(input([p('me', { role: 'host' }), p('a'), p('c', { role: 'cohost' })], { manages: true }));
    expect(views.map((v) => v.may !== undefined)).toEqual([false, true, false]);
  });

  it('guests are labelled, hands and reactions are the right person\'s', () => {
    const views = buildViews(input([p('me'), p('guest:1', {}, 'Ali')], { hands: { 'guest:1': true }, myHand: true, reactions: { me: '🎉' } }));
    expect(views[1]).toMatchObject({ name: 'Ali (guest)', guest: true, handUp: true });
    expect(views[0]).toMatchObject({ handUp: true, reaction: '🎉' });
  });
});

describe('useStableViews', () => {
  it('keeps the same object for a person whose view did not change, and the same array when nothing did', () => {
    const list = [p('me'), p('a'), p('b')];
    const { result, rerender } = renderHook(({ v }) => useStableViews(v), { initialProps: { v: buildViews(input(list)) } });
    const first = result.current;
    rerender({ v: buildViews(input(list)) });
    expect(result.current).toBe(first);
    rerender({ v: buildViews(input(list, { hands: { a: true } })) });
    expect(result.current).not.toBe(first);
    expect(result.current[0]).toBe(first[0]);
    expect(result.current[2]).toBe(first[2]);
    expect(result.current[1]).not.toBe(first[1]);
  });
});
