import { describe, expect, it } from 'vitest';
import { weakPassword } from '../src/signup/password-rules.js';
import { ACCEPT, REJECT } from './password-rules.vectors.js';

describe('weakPassword', () => {
  it.each(REJECT)('rejects %s (%s)', (pw, why) => expect(weakPassword(pw)).toBe(why));
  it.each(ACCEPT)('accepts %s', (pw) => expect(weakPassword(pw)).toBeNull());
  it('stays fast on the longest allowed input', () => {
    const t = Date.now();
    weakPassword('ab'.repeat(64));
    weakPassword('password'.repeat(16));
    expect(Date.now() - t).toBeLessThan(50);
  });
});

describe('input longer than the limit', () => {
  it('is refused before any loop runs, never iterated over', () => {
    const t0 = performance.now();
    expect(weakPassword('Kz7!mQ2#vLp9xRt4'.repeat(8) + 'x')).not.toBeNull(); // 129 characters
    expect(weakPassword('Kz7!mQ2#vLp9xRt4'.repeat(100_000))).not.toBeNull();
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
