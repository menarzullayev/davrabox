// @vitest-environment jsdom
// Copying a join link: the passcode only when asked for, and no false "copied" for an encrypted meeting without its key.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyJoinLink, keyMissing } from './copyLink';
import { rememberPasscode } from './link-passcode';
import { generateMeetingKey, storeKey } from '../e2ee/keys';

const CODE = '12345678901';
const clip = () => {
  const writeText = vi.fn(async (_t: string) => undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
};
afterEach(() => sessionStorage.clear());

describe('copyJoinLink', () => {
  it('null leaves the passcode out even when this tab remembers one; undefined uses the remembered one', async () => {
    const w = clip();
    rememberPasscode(CODE, 'secret-1');
    await copyJoinLink('https://x.example', CODE, null);
    expect(w.mock.calls[0]![0]).toBe(`https://x.example/j/${CODE}`);
    await copyJoinLink('https://x.example', CODE);
    expect(w.mock.calls[1]![0]).toMatch(/#pwd=secret-1$/);
  });
});

describe('keyMissing', () => {
  it('is true only for an encrypted meeting whose key this tab does not hold', () => {
    expect(keyMissing(CODE, false)).toBe(false);
    expect(keyMissing(CODE, undefined)).toBe(false);
    expect(keyMissing(CODE, true)).toBe(true);
    storeKey(CODE, generateMeetingKey());
    expect(keyMissing(CODE, true)).toBe(false);
  });
});
