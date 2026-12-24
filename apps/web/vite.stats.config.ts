import { writeFileSync } from 'node:fs';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from './vite.config';
const out = process.env.STATS_OUT!;
const stats: Plugin = {
  name: 'stats',
  generateBundle(_o, bundle) {
    const res: Record<string, unknown> = {};
    for (const [f, c] of Object.entries(bundle)) {
      if (c.type !== 'chunk') continue;
      const mods = Object.entries(c.modules)
        .map(([id, m]) => [id.replace(/.*node_modules[\\/]\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/]/, 'npm:').replace(/.*apps[\\/]web[\\/]/, ''), m.renderedLength] as const)
        .sort((a, b) => b[1] - a[1]);
      res[f] = { isEntry: c.isEntry, isDynamicEntry: c.isDynamicEntry, imports: c.imports, dynamicImports: c.dynamicImports, size: c.code.length, mods };
    }
    writeFileSync(out, JSON.stringify(res, null, 1));
  },
};
export default defineConfig((env) => mergeConfig((base as any)(env), { plugins: [stats] }));
