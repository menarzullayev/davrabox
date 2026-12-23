// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { GROUPS } from './AdminApp';

describe('admin menu groups', () => {
  it('puts every section in exactly one of two groups; users, departments and attendance are in HR', () => {
    const all = GROUPS.flatMap((g) => [...g.sections]);
    expect(GROUPS).toHaveLength(2);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(['assistant', 'audit', 'encryption', 'integrations', 'overview', 'settings']);
  });
});
