import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

export interface SizeReportChunk {
  file: string;
  /** Source module the chunk stands for (src/landing/Landing.tsx), relative to the app root; null for shared chunks. */
  src: string | null;
  isEntry: boolean;
  /** Chunks loaded together with this one (static imports). */
  imports: string[];
  css: string[];
}

/**
 * Writes `.size-report.json` (next to vite.config.ts, not into dist, so it is never served): every JS chunk with its
 * static imports and CSS. scripts/size-budget.mjs reads it to add up what a first visit of each route downloads.
 */
export function sizeReportPlugin(): Plugin {
  let root = '';
  return {
    name: 'davrabox-size-report',
    apply: 'build',
    configResolved(c) {
      root = c.root;
    },
    generateBundle(_, bundle) {
      const chunks: SizeReportChunk[] = [];
      for (const c of Object.values(bundle)) {
        if (c.type !== 'chunk') continue;
        const meta = (c as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata;
        chunks.push({
          file: c.fileName,
          src: c.facadeModuleId ? relative(root, c.facadeModuleId).replace(/\\/g, '/') : null,
          isEntry: c.isEntry,
          imports: [...c.imports],
          css: [...(meta?.importedCss ?? [])],
        });
      }
      writeFileSync(join(root, '.size-report.json'), JSON.stringify({ chunks }, null, 1));
    },
  };
}
