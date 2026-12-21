import { describe, expect, it } from 'vitest';
import { sceneVersionKey } from './boards-store';

describe('sceneVersionKey', () => {
  const a = { id: 'a', version: 3 };
  const b = { id: 'b', version: 1 };
  it('is the same for the same drawing (a pointer move or selection change)', () => {
    expect(sceneVersionKey([a, b])).toBe(sceneVersionKey([{ ...a }, { ...b }]));
  });
  it('changes when an element is edited, added or deleted (Excalidraw bumps version)', () => {
    const base = sceneVersionKey([a, b]);
    expect(sceneVersionKey([{ ...a, version: 4 }, b])).not.toBe(base);
    expect(sceneVersionKey([a, b, { id: 'c', version: 1 }])).not.toBe(base);
    expect(sceneVersionKey([a, { ...b, version: 2, isDeleted: true }])).not.toBe(base);
  });
  it('tolerates elements without a version', () => {
    expect(sceneVersionKey([{}, null])).toBe('2:0');
  });
});
