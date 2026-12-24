import { saveBlob } from '../download';

/**
 * Where the recorded bytes go. Never to the server.
 * - FileSink: desktop Chrome/Edge (File System Access). The person picks the file before recording starts and every chunk is
 *   written to it as it arrives, so a two-hour meeting is not held in memory.
 * - MemorySink: every other browser. The chunks stay in memory and are offered as a download when the recording stops.
 */
export interface Sink {
  readonly kind: 'file' | 'memory';
  readonly name: string;
  /** Bytes accepted so far. */
  readonly bytes: number;
  write(chunk: Blob): Promise<void>;
  /** Writes what is pending and closes (FileSink) or downloads the file (MemorySink). Rejects when no file was kept. Safe to call twice. */
  close(): Promise<void>;
  /** Gives up without saving more (the file keeps what was written). */
  abort(): Promise<void>;
}

/** Minimal File System Access types (not in TypeScript's DOM library yet). */
interface WritableLike {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}
interface FileHandleLike {
  name: string;
  createWritable(o?: { keepExistingData?: boolean }): Promise<WritableLike>;
}
type SavePicker = (o: { suggestedName: string; types?: Array<{ description: string; accept: Record<string, string[]> }>; startIn?: string }) => Promise<FileHandleLike>;

export function savePicker(w: unknown = typeof window === 'undefined' ? undefined : window): SavePicker | null {
  const f = (w as { showSaveFilePicker?: unknown } | undefined)?.showSaveFilePicker;
  // Not inside a frame (blocked there) and not on a phone (Android Chrome exposes nothing usable).
  return typeof f === 'function' ? (f.bind(w) as SavePicker) : null;
}

/** "The disk is full" from a write: the error name differs between browsers. */
export function isDiskFull(e: unknown): boolean {
  const n = (e as { name?: string } | null)?.name ?? '';
  const m = String((e as { message?: string } | null)?.message ?? '');
  return n === 'QuotaExceededError' || /quota|disk|space|full/i.test(m);
}

export class FileSink implements Sink {
  readonly kind = 'file' as const;
  bytes = 0;
  private chain: Promise<void> = Promise.resolve();
  private failed: unknown = null;
  private closed = false;

  constructor(
    private readonly out: WritableLike,
    readonly name: string,
  ) {}

  /** Writes are queued in order; the first failure is kept and returned by every later write. */
  write(chunk: Blob): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.chain = this.chain.then(async () => {
      if (this.failed) throw this.failed;
      try {
        await this.out.write(chunk);
        this.bytes += chunk.size;
      } catch (e) {
        this.failed = e;
        throw e;
      }
    });
    return this.chain;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.chain.catch(() => undefined);
    // The browser puts the file in place only now: a failure here means there is no recording at all, so it is passed on.
    await this.out.close();
  }

  async abort(): Promise<void> {
    // Closing (not aborting) keeps what was written: half a meeting is better than none.
    await this.close().catch(() => undefined);
  }
}

export class MemorySink implements Sink {
  readonly kind = 'memory' as const;
  bytes = 0;
  private parts: Blob[] = [];
  private done = false;

  constructor(
    readonly name: string,
    private readonly mime: string,
    private readonly save: (b: Blob, name: string) => void = saveBlob,
  ) {}

  async write(chunk: Blob): Promise<void> {
    if (this.done) return;
    this.parts.push(chunk);
    this.bytes += chunk.size;
  }

  async close(): Promise<void> {
    if (this.done) return;
    this.done = true;
    if (this.bytes > 0) this.save(new Blob(this.parts, { type: this.mime.split(';')[0] }), this.name);
    this.parts = [];
  }

  async abort(): Promise<void> {
    await this.close();
  }
}

/**
 * Opens the sink. Must run inside the click that starts the recording (the file picker needs that gesture). Returns null
 * when the person closed the picker. Falls back to memory when the picker is not available or not allowed here.
 */
export async function openSink(name: string, mime: string, picker: SavePicker | null = savePicker()): Promise<Sink | null> {
  if (picker) {
    const ext = name.slice(name.lastIndexOf('.'));
    try {
      const handle = await picker({ suggestedName: name, startIn: 'videos', types: [{ description: 'Video', accept: { [mime.split(';')[0]!]: [ext] } }] });
      return new FileSink(await handle.createWritable(), handle.name || name);
    } catch (e) {
      if ((e as { name?: string } | null)?.name === 'AbortError') return null;
      // SecurityError (in a frame, no gesture) or anything else: record into memory instead.
    }
  }
  return new MemorySink(name, mime);
}
