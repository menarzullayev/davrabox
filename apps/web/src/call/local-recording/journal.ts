import type { Sink } from './sink';

/**
 * A second copy of the recording while it is being made, in the browser's private storage on this computer (OPFS). The picked
 * file is put in place only when it is closed, and a memory recording lives in the tab: a crash, a closed laptop or a power cut
 * would take the whole meeting. With the copy at most the last PART_MS are lost: the home screen offers what is left.
 * The copy goes as soon as the recording is saved, and after KEEP_MS in any case. Never for guests (no account to offer it to).
 */
const DIR = 'recordings';
const PART_MS = 20_000;
export const KEEP_MS = 7 * 24 * 3_600_000;
/** Below this much free space the copy is not made: the recording itself needs the room. */
const MIN_FREE = 2 * 1024 ** 3;

export interface JournalMeta {
  name: string;
  mime: string;
  /** The account that recorded (the sign-in subject): nobody else on a shared computer is offered it. */
  owner: string;
  startedAt: number;
}
export interface Leftover extends JournalMeta {
  id: string;
  bytes: number;
}

interface Env {
  root(): Promise<FileSystemDirectoryHandle>;
  locks: Pick<LockManager, 'request' | 'query'>;
  free(): Promise<number>;
}

function browserEnv(): Env | null {
  if (typeof navigator === 'undefined' || !navigator.locks || typeof navigator.storage?.getDirectory !== 'function') return null;
  if (typeof FileSystemFileHandle === 'undefined' || !('createWritable' in FileSystemFileHandle.prototype)) return null;
  return {
    root: () => navigator.storage.getDirectory(),
    locks: navigator.locks,
    free: async () => {
      const e = await navigator.storage.estimate();
      return (e.quota ?? 0) - (e.usage ?? 0);
    },
  };
}

const lockName = (id: string) => `davra-recording-${id}`;

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: Blob | string): Promise<void> {
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await out.write(data);
  await out.close(); // only a closed file is on the disk
}

/** Wraps a sink so that everything written to it is also kept in the journal. Any trouble with the copy only ends the copy. */
export async function withJournal(sink: Sink, meta: JournalMeta, env: Env | null = browserEnv()): Promise<Sink> {
  if (!env) return sink;
  let dir: FileSystemDirectoryHandle;
  let base: FileSystemDirectoryHandle;
  const id = crypto.randomUUID();
  let release: () => void = () => undefined;
  try {
    if ((await env.free()) < MIN_FREE) return sink;
    base = await (await env.root()).getDirectoryHandle(DIR, { create: true });
    // Held while this tab records: a copy without its lock belongs to a recording that was cut off.
    await new Promise<void>((locked, failed) => {
      env.locks.request(lockName(id), () => {
        locked();
        return new Promise<void>((r) => (release = r));
      }).catch(failed);
    });
    dir = await base.getDirectoryHandle(id, { create: true });
    await writeFile(dir, 'meta.json', JSON.stringify(meta));
  } catch {
    release();
    return sink;
  }

  let pending: Blob[] = [];
  let since = Date.now();
  let part = 0;
  let broken = false;
  let chain: Promise<void> = Promise.resolve();
  const flush = () => {
    if (!pending.length || broken) return chain;
    const data = new Blob(pending);
    const name = String(part++).padStart(6, '0');
    pending = [];
    since = Date.now();
    chain = chain.then(() => writeFile(dir, name, data)).catch(() => {
      broken = true; // the disk is full or the storage was cleared: the parts so far stay, the recording goes on
    });
    return chain;
  };
  let closing: Promise<void> | null = null;
  const finish = async (saved: boolean) => {
    if (saved) {
      pending = [];
      await chain;
      await base.removeEntry(id, { recursive: true }).catch(() => undefined);
    } else await flush();
    release();
  };
  const kept: Sink = {
    kind: sink.kind,
    name: sink.name,
    get bytes() {
      return sink.bytes;
    },
    write(chunk) {
      if (!broken && !closing) {
        pending.push(chunk);
        if (Date.now() - since >= PART_MS) void flush();
      }
      return sink.write(chunk);
    },
    close() {
      closing ??= sink.close().then(
        () => finish(true),
        async (e: unknown) => {
          await finish(false);
          throw e;
        },
      );
      return closing;
    },
    async abort() {
      await kept.close().catch(() => undefined);
    },
  };
  return kept;
}

async function partsOf(dir: FileSystemDirectoryHandle): Promise<File[]> {
  const files: Array<[string, File]> = [];
  for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind === 'file' && /^\d{6}$/.test(name)) files.push([name, await (h as FileSystemFileHandle).getFile()]);
  }
  return files.sort(([a], [b]) => (a < b ? -1 : 1)).map(([, f]) => f);
}

/** This account's recordings that were cut off. Also clears copies that are too old or empty. */
export async function leftovers(owner: string, env: Env | null = browserEnv(), now = Date.now()): Promise<Leftover[]> {
  if (!env) return [];
  let base: FileSystemDirectoryHandle;
  try {
    base = await (await env.root()).getDirectoryHandle(DIR);
  } catch {
    return []; // nothing was ever recorded here
  }
  const live = new Set(((await env.locks.query()).held ?? []).map((l) => l.name));
  const ids: string[] = [];
  for await (const [name, h] of (base as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) if (h.kind === 'directory' && !live.has(lockName(name))) ids.push(name);
  const out: Leftover[] = [];
  for (const id of ids) {
    try {
      const dir = await base.getDirectoryHandle(id);
      const meta = JSON.parse(await (await (await dir.getFileHandle('meta.json')).getFile()).text()) as JournalMeta;
      const bytes = (await partsOf(dir)).reduce((n, f) => n + f.size, 0);
      if (bytes === 0 || now - meta.startedAt > KEEP_MS) await base.removeEntry(id, { recursive: true });
      else if (meta.owner === owner) out.push({ ...meta, id, bytes });
    } catch {
      await base.removeEntry(id, { recursive: true }).catch(() => undefined); // cut off before anything was written
    }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

/** The parts as one file; they stay on the disk, so a two-hour recording is not read into memory. */
export async function leftoverFile(l: Leftover, env: Env | null = browserEnv()): Promise<Blob> {
  const dir = await (await (await env!.root()).getDirectoryHandle(DIR)).getDirectoryHandle(l.id);
  return new Blob(await partsOf(dir), { type: l.mime.split(';')[0] });
}

export async function deleteLeftover(id: string, env: Env | null = browserEnv()): Promise<void> {
  await (await (await env!.root()).getDirectoryHandle(DIR)).removeEntry(id, { recursive: true });
}
