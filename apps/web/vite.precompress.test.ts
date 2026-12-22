import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { precompressDir } from './vite.precompress';

let dir = '';
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('precompressDir', () => {
  it('writes .br and .gz next to large text files, recursively, and they decompress to the original', async () => {
    dir = await mkdtemp(join(tmpdir(), 'precompress-'));
    await mkdir(join(dir, 'assets'));
    const js = 'export const x = "SamMeet";\n'.repeat(400);
    await writeFile(join(dir, 'assets', 'index-abc.js'), js);
    await writeFile(join(dir, 'index.html'), '<!doctype html>' + '<p>salom</p>'.repeat(200));
    await precompressDir(dir);
    expect(brotliDecompressSync(await readFile(join(dir, 'assets', 'index-abc.js.br'))).toString()).toBe(js);
    expect(gunzipSync(await readFile(join(dir, 'assets', 'index-abc.js.gz'))).toString()).toBe(js);
    expect((await readdir(dir)).sort()).toEqual(['assets', 'index.html', 'index.html.br', 'index.html.gz']);
  });

  it('skips small files, files that are compressed already, and incompressible data', async () => {
    dir = await mkdtemp(join(tmpdir(), 'precompress-'));
    await writeFile(join(dir, 'tiny.js'), 'x=1');
    await writeFile(join(dir, 'font.woff2'), Buffer.alloc(4096, 7));
    await writeFile(join(dir, 'noise.json'), randomBytes(8192));
    const done = await precompressDir(dir);
    expect(done.map((f) => f.file.endsWith('noise.json'))).toEqual([true]);
    expect((await readdir(dir)).sort()).toEqual(['font.woff2', 'noise.json', 'tiny.js']);
  });
});
