import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { carryPasscode, takeCarriedPasscode } from './link-passcode';

function memoryStore(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('carrying a link passcode across the sign-in redirect', () => {
  it('returns the carried passcode once and then forgets it', () => {
    const store = memoryStore();
    carryPasscode('s3cret pass', store);
    expect(takeCarriedPasscode(store)).toBe('s3cret pass');
    expect(takeCarriedPasscode(store)).toBeNull();
    expect(store.length).toBe(0);
  });

  it('carries nothing for an empty or malformed passcode', () => {
    const store = memoryStore();
    carryPasscode('', store);
    carryPasscode(null, store);
    carryPasscode('a\u0000b', store);
    carryPasscode('x'.repeat(65), store);
    expect(store.length).toBe(0);
  });

  it('ignores a tampered stored value and still clears it', () => {
    const store = memoryStore();
    store.setItem('davra.linkPasscode', 'bad\u0007value');
    expect(takeCarriedPasscode(store)).toBeNull();
    expect(store.length).toBe(0);
  });

  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, removeItem: () => undefined, setItem: () => { throw new Error('denied'); } };
    expect(() => carryPasscode('abcdef', broken)).not.toThrow();
    expect(takeCarriedPasscode(broken)).toBeNull();
  });

  it('never puts anything into the OIDC state (it is a query parameter the servers see)', () => {
    const auth = readFileSync(new URL('../auth.ts', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
    expect(auth).not.toMatch(/url_state\s*:/);
    expect(app).not.toMatch(/urlState|url_state/);
  });
});
