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
