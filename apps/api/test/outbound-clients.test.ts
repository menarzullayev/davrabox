import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every S3 and LiveKit client the API builds must carry the explicit bounds from common/timeouts.ts: the AWS SDK has no
// request timeout by default, so one client built without them can hold a request (and a pool slot) on a hung MinIO.
// The privacy eraser and the room-metrics client in main.ts were built without them. No database or network needed.

const SRC = join(import.meta.dirname, '..', 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** The argument text of every `new <ctor>(...)` in the source, with balanced parentheses. */
function constructions(text: string, ctor: string): string[] {
  const out: string[] = [];
  let i = text.indexOf(`new ${ctor}(`);
  while (i >= 0) {
    let depth = 0;
    let j = i + `new ${ctor}`.length;
    for (; j < text.length; j++) {
      if (text[j] === '(') depth++;
      else if (text[j] === ')' && --depth === 0) break;
    }
    out.push(text.slice(i, j + 1));
    i = text.indexOf(`new ${ctor}(`, j);
  }
  return out;
}

describe('outbound clients have explicit timeouts', () => {
  // Comments are dropped first (common/timeouts.ts shows `new S3Client({...})` in its own documentation).
  const all = files(SRC).map((f) => ({ f, text: readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '') }));

  it('every S3Client spreads s3ClientOptions()', () => {
    const found = all.flatMap(({ f, text }) => constructions(text, 'S3Client').map((c) => ({ f, c })));
    expect(found.length).toBeGreaterThanOrEqual(4);
    for (const { f, c } of found) expect(c, f).toContain('s3ClientOptions(');
  });

  it('every RoomServiceClient passes livekitClientOptions()', () => {
    const found = all.flatMap(({ f, text }) => constructions(text, 'RoomServiceClient').map((c) => ({ f, c })));
    expect(found.length).toBeGreaterThanOrEqual(5);
    for (const { f, c } of found) expect(c, f).toContain('livekitClientOptions()');
  });
});
