import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? cssFiles(join(dir, f)) : f.endsWith('.css') ? [join(dir, f)] : []));

describe('CSS selectors', () => {
  it('no pseudo-element (::backdrop, ::before …) inside :is()/:where()/:not()/:has(): it matches nothing there', () => {
    const bad: string[] = [];
    for (const file of cssFiles(src)) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/:(?:is|where|not|has)\(([^()]*)\)/g)) {
        if (m[1]!.includes('::')) bad.push(`${relative(src, file)}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('liquid glass blurs behind the modal dialog (its ::backdrop) as well as sheets and the call scrim', () => {
    const css = readFileSync(join(src, 'glass', 'liquid-glass.css'), 'utf8');
    expect(css).toMatch(/:root\[data-style='liquid-glass'\] \.dx-dialog::backdrop \{\s*-webkit-backdrop-filter: blur/);
  });
});
