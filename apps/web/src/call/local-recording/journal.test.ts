import { describe, expect, it, vi } from 'vitest';
import { KEEP_MS, deleteLeftover, leftoverFile, leftovers, withJournal } from './journal';
import { MemorySink } from './sink';

// A small stand-in for the browser's private storage and locks.
class Dir {
  kind = 'directory' as const;
  items = new Map<string, Dir | FileH>();
  async getDirectoryHandle(n: string, o?: { create?: boolean }) {
    if (!this.items.has(n)) {
      if (!o?.create) throw new Error('NotFoundError');
      this.items.set(n, new Dir());
    }
    return this.items.get(n) as Dir;
  }
  async getFileHandle(n: string, o?: { create?: boolean }) {
    if (!this.items.has(n)) {
      if (!o?.create) throw new Error('NotFoundError');
      this.items.set(n, new FileH());
    }
    return this.items.get(n) as FileH;
  }
  async removeEntry(n: string) {
    this.items.delete(n);
  }
  async *entries() {
    yield* [...this.items.entries()];
  }
}
class FileH {
  kind = 'file' as const;
  data = new Blob([]);
  async getFile() {
    return this.data;
  }
  async createWritable() {
    let next = new Blob([]);
    return { write: async (d: Blob | string) => void (next = new Blob([d])), close: async () => void (this.data = next) };
  }
}
function fakeEnv(free = 10 * 1024 ** 3) {
  const root = new Dir();
  const held = new Set<string>();
  const env = {
    root: async () => root,
    free: async () => free,
    locks: {
      request: async (name: string, cb: () => Promise<void>) => {
        held.add(name);
        await cb();
        held.delete(name);
      },
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
    },
  };
  return { env: env as unknown as NonNullable<Parameters<typeof withJournal>[2]>, root, held };
}
const meta = { name: 'SamMeet a.webm', mime: 'video/webm;codecs=vp9', owner: 'me', startedAt: 1_000 };

describe('recording journal', () => {
  it('is gone once the recording is saved', async () => {
    const { env, held } = fakeEnv();
    const save = vi.fn();
    const s = await withJournal(new MemorySink('a.webm', meta.mime, save), meta, env);
    await s.write(new Blob(['abc']));
    expect(s.bytes).toBe(3);
    await s.close();
    expect(save).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(held.size).toBe(0));
    expect(await leftovers('me', env, 2_000)).toEqual([]);
  });

  it('offers a recording that could not be saved, in order, to its own account only', async () => {
    const { env, held } = fakeEnv();
    const s = await withJournal(new MemorySink('a.webm', meta.mime, () => { throw new Error('blocked'); }), meta, env);
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(Date.now() + 30_000);
    await s.write(new Blob(['one ']));
    clock.mockReturnValue(Date.now() + 60_000);
    await s.write(new Blob(['two']));
    clock.mockRestore();
    expect(await leftovers('me', env, 2_000)).toEqual([]); // still being recorded
    await expect(s.close()).rejects.toThrow('blocked');
    await vi.waitFor(() => expect(held.size).toBe(0));
    expect(await leftovers('someone else', env, 2_000)).toEqual([]);
    const [left] = await leftovers('me', env, 2_000);
    expect(left).toMatchObject({ name: meta.name, bytes: 7 });
    expect(await (await leftoverFile(left!, env)).text()).toBe('one two');
    await deleteLeftover(left!.id, env);
    expect(await leftovers('me', env, 2_000)).toEqual([]);
  });

  it('clears old copies, and makes none on a nearly full disk', async () => {
    const { env, root, held } = fakeEnv();
    const s = await withJournal(new MemorySink('a.webm', meta.mime, () => { throw new Error('x'); }), meta, env);
    await s.write(new Blob(['x']));
    await s.close().catch(() => undefined);
    await vi.waitFor(() => expect(held.size).toBe(0));
    expect(await leftovers('me', env, 1_001 + KEEP_MS)).toEqual([]);
    expect((root.items.get('recordings') as Dir).items.size).toBe(0);
    const full = fakeEnv(1024);
    const plain = new MemorySink('b.webm', meta.mime);
    expect(await withJournal(plain, meta, full.env)).toBe(plain);
  });
});
