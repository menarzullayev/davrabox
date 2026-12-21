import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { designMd, designMdFiles } from './design-md.js';
import { STYLE_IDS, resolveColours } from './tokens.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('DESIGN.md files', () => {
  it('docs/design-md matches tokens.ts (run `pnpm --filter @davrabox/design-tokens design-md` after a token change)', () => {
    for (const [rel, text] of Object.entries(designMdFiles())) {
      expect(existsSync(join(root, rel)), rel).toBe(true);
      expect(readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n'), rel).toBe(text);
    }
  });
  it('one file per style and mode, plus the index', () => {
    expect(Object.keys(designMdFiles())).toHaveLength(STYLE_IDS.length * 2 + 1);
  });
  it('carries the resolved colours of the style, not the base ones', () => {
    const md = designMd('editorial', 'light');
    expect(md).toContain(`neutral: "${resolveColours('editorial', 'light').bg}"`);
    expect(md).toContain('fontFamily: Georgia');
    expect(designMd('swiss', 'dark')).toContain('md: 0px');
  });
  it('negative: every token reference in components points at a defined token', () => {
    for (const style of STYLE_IDS) {
      for (const mode of ['dark', 'light'] as const) {
        const md = designMd(style, mode);
        const yaml = md.slice(4, md.indexOf('\n---', 4));
        const defined = new Set<string>();
        let group = '';
        for (const line of yaml.split('\n')) {
          const top = /^([a-z]+):/.exec(line);
          if (top) group = top[1]!;
          const sub = /^ {2}([a-z0-9-]+):/.exec(line);
          if (sub) defined.add(`${group}.${sub[1]}`);
        }
        for (const [, ref] of yaml.matchAll(/"\{([a-z0-9.-]+)\}"/g)) expect(defined.has(ref!), `${style}-${mode}: ${ref}`).toBe(true);
      }
    }
  });
});
