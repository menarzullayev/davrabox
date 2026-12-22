import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { Plugin } from 'vite';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

/** Text-like files worth compressing; images, fonts and video are compressed already. */
export const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|wasm|txt|xml|tflite|webmanifest)$/;
/** Smaller than this, the headers outweigh the saving. */
export const MIN_BYTES = 1024;
/** A compressed copy is kept only when it saves at least this share. */
const MAX_RATIO = 0.9;

async function* files(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else yield p;
  }
}

/**
 * Writes `name.br` (Brotli, quality 11) and `name.gz` (gzip -9) next to every compressible file of the build. nginx serves
 * them as they are (nginx.conf: gzip_static for .gz, try_files for .br), so a phone gets the smallest copy and the server
 * spends no CPU compressing at request time. Returns what was written, for the test and the build log.
 */
export async function precompressDir(dir: string): Promise<{ file: string; raw: number; br?: number; gz?: number }[]> {
  const jobs: Promise<{ file: string; raw: number; br?: number; gz?: number }>[] = [];
  for await (const file of files(dir)) {
    if (!COMPRESSIBLE.test(file)) continue;
    const size = (await stat(file)).size;
    if (size < MIN_BYTES) continue;
    jobs.push(
      (async () => {
        const raw = await readFile(file);
        const [b, g] = await Promise.all([
          br(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }),
          gz(raw, { level: 9 }),
        ]);
        const out: { file: string; raw: number; br?: number; gz?: number } = { file, raw: raw.length };
        if (b.length <= raw.length * MAX_RATIO) {
          await writeFile(`${file}.br`, b);
          out.br = b.length;
        }
        if (g.length <= raw.length * MAX_RATIO) {
          await writeFile(`${file}.gz`, g);
          out.gz = g.length;
        }
        return out;
      })(),
    );
  }
  return Promise.all(jobs);
}

export function precompressPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'davrabox-precompress',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir.startsWith('/') || /^[A-Za-z]:/.test(c.build.outDir) ? c.build.outDir : join(c.root, c.build.outDir);
    },
    async closeBundle() {
      const done = await precompressDir(outDir);
      const raw = done.reduce((n, f) => n + f.raw, 0);
      const brotli = done.reduce((n, f) => n + (f.br ?? f.raw), 0);
      this.info?.(`precompressed ${done.length} files: ${(raw / 1048576).toFixed(1)} MB -> ${(brotli / 1048576).toFixed(1)} MB brotli`);
    },
  };
}
