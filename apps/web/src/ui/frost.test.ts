import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STYLE_IDS, styles } from '@davrabox/design-tokens';

const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (text: string) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: (m[1] ?? '').trim(), body: m[2] ?? '' }));
const sheets = ['ui/ui.css', 'glass/liquid-glass.css'].map(src);

describe('backdrop filters', () => {
  // A filter (even blur(0px)) or transform on the dialog box makes it the reference box of position:fixed children: the
  // dropdowns, date picker and phone sheets portaled into an open dialog were placed off their anchors and clipped.
  it('no rule puts a backdrop filter on the dialog box itself (only on its ::before layer)', () => {
    const bad = sheets.flatMap((s) =>
      rules(s)
        .filter((r) => /backdrop-filter:\s*(?!none)\S/.test(r.body))
        .flatMap((r) => r.sel.split(/,(?![^(]*\))/).map((x) => x.trim()))
        .filter((x) => /\.dx-dialog(?!::before|::backdrop|[\w-])/.test(x)),
    );
    expect(bad).toEqual([]);
  });

  it('no dialog open animation fills forwards (a filled end keeps an identity matrix, which still captures fixed children)', () => {
    const bad = sheets.flatMap((s) => rules(s).filter((r) => /\.dx-dialog\b/.test(r.sel) && /animation:[^;]*\b(both|forwards)\b/.test(r.body)).map((r) => r.sel));
    expect(bad).toEqual([]);
  });

  it('ui.css frosts panels only in the styles whose blur is not 0 (liquid glass has its own material)', () => {
    const blurred = STYLE_IDS.filter((id) => {
      const def = styles[id];
      const v = (def.vars as Record<string, string> | undefined)?.['blur'];
      return !def.ownChrome && v !== undefined && parseFloat(v) > 0;
    });
    const ui = rules(sheets[0]!).filter((r) => /backdrop-filter:\s*blur\(var\(--blur\)\)/.test(r.body));
    const frosted = [...new Set(ui.flatMap((r) => [...r.sel.matchAll(/\[data-style='([\w-]+)'\]/g)].map((m) => m[1])))];
    expect(frosted.sort()).toEqual([...blurred].sort());
    // Every blur(var(--blur)) rule is scoped to a style: unscoped it would cost a compositing layer per element everywhere.
    expect(ui.flatMap((r) => r.sel.split(/,(?![^(]*\))/)).filter((x) => !x.includes('[data-style='))).toEqual([]);
  });
});
