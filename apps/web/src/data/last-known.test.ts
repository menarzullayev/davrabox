// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { rememberSignedIn } from '../auth';
import { keepLastKnown, lastKnown } from './last-known';

beforeEach(() => localStorage.clear());

describe('what the page draws first after a reload', () => {
  it('is the last answer for the same account only', () => {
    keepLastKnown('panel', 'u1|', { platform: true });
    expect(lastKnown('panel', 'u1|')).toEqual({ platform: true });
    expect(lastKnown('panel', 'u2|')).toBeUndefined();
    expect(lastKnown('checklist', 'u1|')).toBeUndefined();
    expect(lastKnown('panel', '')).toBeUndefined();
  });
  it('is forgotten when the session ends', () => {
    keepLastKnown('panel', 'u1|', { platform: true });
    rememberSignedIn(false);
    expect(lastKnown('panel', 'u1|')).toBeUndefined();
  });
  it('a broken value is ignored', () => {
    localStorage.setItem('sammeet.last.panel', '{');
    expect(lastKnown('panel', 'u1|')).toBeUndefined();
  });
});
