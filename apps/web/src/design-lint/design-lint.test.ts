// A ratchet, not a wall: the places that still use a literal colour, an off-list breakpoint, a literal px or a raw control are
// recorded in baseline.json. A file may only get better. New code uses tokens, named breakpoints and the ui/ components.
// After a clean-up run `pnpm --filter @davrabox/web design-lint:update` to lock the improvement in.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { breakpoints } from '@davrabox/design-tokens';
import { adHocActionRows, buttonProblems, countFile, scanAll, walk, type FileCounts } from './scan';

const here = dirname(fileURLToPath(import.meta.url));
const allowed = Object.values(breakpoints);
const now = scanAll(join(here, '..'), allowed);
if (process.env['UPDATE_DESIGN_LINT']) writeFileSync(join(here, 'baseline.json'), JSON.stringify(now, null, 1) + '\n');
const baseline = JSON.parse(readFileSync(join(here, 'baseline.json'), 'utf8')) as Record<string, FileCounts>;
const KINDS: Array<keyof FileCounts> = ['colours', 'offBreakpoints', 'literalPx', 'rawControls', 'adHocActions'];

describe('design lint (ratchet)', () => {
  for (const kind of KINDS) {
    it(`no file adds ${kind} beyond its recorded baseline`, () => {
      const worse = Object.entries(now)
        .filter(([f, c]) => c[kind] > (baseline[f]?.[kind] ?? 0))
        .map(([f, c]) => `${f}: ${c[kind]} (allowed ${baseline[f]?.[kind] ?? 0})`);
      expect(worse, `Use design tokens, named breakpoints and ui components instead (${kind})`).toEqual([]);
    });
  }

  it('the scanner counts what it claims to', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dlint-'));
    try {
      const css = join(dir, 'a.css');
      writeFileSync(css, '/* #fff */ .a { color: #fff; background: rgba(0,0,0,.5); margin: 12px; }\n@media (min-width: 960px) { .a { padding: 8px; } }\n@media (max-width: 479px) { .a { top: 1px; } }\n@media (min-width: 777px) { .a { top: 2px; } }\n');
      expect(countFile(css, allowed)).toEqual({ colours: 2, offBreakpoints: 1, literalPx: 4, rawControls: 0, adHocActions: 0 });
      const tsx = join(dir, 'b.tsx');
      writeFileSync(tsx, "const c = '#aabbcc'; export const x = <><button>a</button><select/><input/><Button/></>;");
      expect(countFile(tsx, allowed)).toEqual({ colours: 1, offBreakpoints: 0, literalPx: 0, rawControls: 3, adHocActions: 0 });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe('ad-hoc button rows', () => {
  it('flags the three hand-built patterns, however the classes are ordered', () => {
    expect(adHocActionRows('<div className="row toolbar"/><div className="toolbar row grow"/><div className="modal-actions"/><div className={`ro-toolbar`}/>')).toBe(4);
  });
  it('leaves ActionBar and look-alike classes alone', () => {
    expect(adHocActionRows('<ActionBar context="form"/><div className="row"/><div className="toolbar"/><div className="modal-actions-x"/><div className="ro-toolbar-x"/>')).toBe(0);
  });
});

// Cascade layers: the app's own styles live in `@layer dx`, so the unlayered liquid-glass rules can override them by design.
// Anything else left unlayered beats the whole kit and leaks across the app (the admin chunk once restyled every dialog).
describe('cascade layers', () => {
  const root = join(here, '..');
  const sheets = walk(root).filter((f) => f.endsWith('.css')).map((f) => ({ name: relative(root, f).split(sep).join('/'), src: readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }));
  const UNLAYERED_OK = /^(glass\/|fonts\.css$|admin\/admin\.css$)/;

  it('every stylesheet outside glass/ is in a cascade layer', () => {
    const loose = sheets.filter((s) => !UNLAYERED_OK.test(s.name) && !/@layer (dx|legacy)\s*\{/.test(s.src)).map((s) => s.name);
    expect(loose).toEqual([]);
  });

  it('admin.css (unlayered) only styles the admin root', () => {
    const admin = sheets.find((s) => s.name === 'admin/admin.css');
    expect(admin).toBeDefined();
    const selectors = [...(admin?.src ?? '').matchAll(/([^{}]+)\{/g)].map((m) => (m[1] ?? '').trim()).filter((x) => !x.startsWith('@')).flatMap((x) => x.split(/,(?![^(]*\))/).map((y) => y.trim()));
    const escaping = selectors.filter((x) => !/^(\.adm(\s|:|$|-)|\.sh \.sh-admin-slot )/.test(x));
    expect(escaping).toEqual([]);
  });

  it('no !important outside the reduced-motion rules', () => {
    const hits = sheets.filter((s) => s.name !== 'ui/ui.css' && s.src.includes('!important')).map((s) => s.name);
    expect(hits).toEqual([]);
  });
});

// Buttons: one component, one set of looks. These rules have no baseline — every file passes.
describe('buttons', () => {
  const root = join(here, '..');
  const files = walk(root).filter((f) => f.endsWith('.tsx')).map((f) => relative(root, f).split(sep).join('/'));
  const problems = files.flatMap((f) => buttonProblems(readFileSync(join(root, f), 'utf8'), /^(ui|styleguide)\//.test(f)).map((p) => `${f}: ${p}`));

  it('variants, IconButton and ButtonLink are used instead of classes and hand-built buttons', () => {
    expect(problems).toEqual([]);
  });

  it('the button rules catch what they claim to', () => {
    const bad = `<Button className="primary" variant="primary">a</Button><Button className={x ? 'danger' : 'primary'}>b</Button><Button icon={<IconX size={16} />} aria-label="x" /><a className="dx-btn" href="/">c</a>`;
    expect(buttonProblems(bad, false)).toHaveLength(4);
    const good = `<Button variant="danger-ghost" icon={<IconTrash />}>Delete</Button><IconButton icon={<IconX />} label="Close" /><ButtonLink href="/">Go</ButtonLink>`;
    expect(buttonProblems(good, false)).toEqual([]);
  });
});
