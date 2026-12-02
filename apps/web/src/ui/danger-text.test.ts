import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function css(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? css(p) : p.endsWith('.css') ? [p] : [];
  });
}

describe('error text colour', () => {
  // --danger-text is textOnDanger (the text ON a filled danger button): as text colour on a card it was white on white, 1.02:1.
  it('never uses --danger-text as a text colour; error text uses --danger-fg', () => {
    // A rule that also paints a danger background (the filled button) is the legitimate use.
    const bad = css(join(__dirname, '..')).filter((f) =>
      readFileSync(f, 'utf8').split('}').some((rule) => /(^|[;{\s])color:\s*var\(--danger-text/.test(rule) && !/background:\s*var\(--danger/.test(rule)),
    );
    expect(bad.map((f) => f.slice(f.indexOf('src')))).toEqual([]);
  });
});
