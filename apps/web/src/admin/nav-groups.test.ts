// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { GROUPS } from './AdminApp';

describe('admin menu groups', () => {
  it('puts every section in exactly one of three groups', () => {
    const all = GROUPS.flatMap((g) => [...g.sections]);
    expect(GROUPS).toHaveLength(3);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(['assistant', 'audit', 'departments', 'encryption', 'integrations', 'overview', 'policies', 'privacy', 'settings', 'users']);
  });
});
