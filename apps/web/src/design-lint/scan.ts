import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export interface FileCounts {
  /** Hex or rgb()/rgba() colours written into a stylesheet or component instead of a token. */
  colours: number;
  /** `@media` width conditions that are not one of the named breakpoints. */
  offBreakpoints: number;
  /** Literal px values in stylesheets (spacing and sizes should come from the scale). */
  literalPx: number;
  /** Raw <button>, <select> and <input> in components (use the ui/ components). */
  rawControls: number;
  /** Hand-built button rows (`row toolbar`, `modal-actions`, `ro-toolbar`): use ActionBar (ui/ActionBar.tsx). */
  adHocActions: number;
}

const AD_HOC_ACTIONS = /className=(?:"([^"]*)"|\{\s*[`'"]([^`'"]*)[`'"])/g;
/** Number of `className` values that are one of the ad-hoc button-row patterns. */
export function adHocActionRows(src: string): number {
  let n = 0;
  for (const m of src.matchAll(AD_HOC_ACTIONS)) {
    const t = (m[1] ?? m[2] ?? '').split(/\s+/);
    if (t.includes('modal-actions') || t.includes('ro-toolbar') || (t.includes('row') && t.includes('toolbar'))) n++;
  }
  return n;
}

const SKIP_DIR = new Set(['node_modules', 'dist', 'prefs']);
const SKIP_FILE = /(\.test\.|\.generated\.|design-lint\/)/;

export function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIR.has(name)) walk(p, out);
    } else if (/\.(css|tsx?)$/.test(name) && !SKIP_FILE.test(p.split(sep).join('/'))) out.push(p);
  }
  return out;
}

export function countFile(path: string, allowedBreakpoints: readonly number[]): FileCounts {
  const src = readFileSync(path, 'utf8');
  const css = path.endsWith('.css');
  const counts: FileCounts = { colours: 0, offBreakpoints: 0, literalPx: 0, rawControls: 0, adHocActions: 0 };
  if (css) {
    const noComments = src.replace(/\/\*[\s\S]*?\*\//g, '');
    counts.colours = (noComments.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g) ?? []).length;
    counts.literalPx = (noComments.replace(/@media[^{]*/g, '').match(/\b\d+(?:\.\d+)?px\b/g) ?? []).length;
    for (const m of noComments.matchAll(/@media[^{]*/g)) {
      for (const w of m[0].matchAll(/\((?:min|max)-width:\s*(\d+)px\)/g)) {
        const v = Number(w[1]);
        if (!allowedBreakpoints.includes(v) && !allowedBreakpoints.includes(v + 1)) counts.offBreakpoints++;
      }
    }
  } else {
    counts.colours = (src.match(/['"`]#[0-9a-fA-F]{6}['"`]/g) ?? []).length;
    counts.rawControls = (src.match(/<(?:button|select|input)\b/g) ?? []).length;
    counts.adHocActions = adHocActionRows(src);
  }
  return counts;
}

export function scanAll(srcDir: string, allowedBreakpoints: readonly number[]): Record<string, FileCounts> {
  const out: Record<string, FileCounts> = {};
  for (const f of walk(srcDir)) {
    const c = countFile(f, allowedBreakpoints);
    if (c.colours || c.offBreakpoints || c.literalPx || c.rawControls || c.adHocActions) out[relative(srcDir, f).split(sep).join('/')] = c;
  }
  return out;
}

/** Each `<Button …>` / `<Button … />` opening tag in a component, found by matching braces (attributes hold JSX like `icon={<X />}`). */
export function buttonTags(src: string): Array<{ tag: string; selfClosing: boolean }> {
  const out: Array<{ tag: string; selfClosing: boolean }> = [];
  let i = src.indexOf('<Button');
  while (i >= 0) {
    let j = i + 7;
    let depth = 0;
    if (/[\s/>]/.test(src[j] ?? '')) {
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (depth === 0 && src.startsWith('/>', j)) { out.push({ tag: src.slice(i, j + 2), selfClosing: true }); break; }
        else if (depth === 0 && c === '>') { out.push({ tag: src.slice(i, j + 1), selfClosing: false }); break; }
      }
    }
    i = src.indexOf('<Button', j);
  }
  return out;
}

/**
 * Button rules with no baseline (every file must pass):
 * - the look comes from `variant`, never from a `primary`/`danger` class (those classes style nothing since the CSS layers);
 * - a button with only an icon is an `IconButton` (square, required label, tooltip);
 * - outside ui/, a link drawn as a button is a `ButtonLink`, not a hand-built `dx-btn` anchor.
 */
export function buttonProblems(src: string, inUiKit: boolean): string[] {
  const out: string[] = [];
  for (const { tag, selfClosing } of buttonTags(src)) {
    if (/className=(?:"(?:[^"]*\s)?(?:primary|danger)(?:\s[^"]*)?"|\{[^}]*'(?:primary|danger)'[^}]*\})/.test(tag)) out.push(`variant as a class: ${tag.slice(0, 80)}`);
    if (selfClosing && /\bicon=/.test(tag)) out.push(`icon-only Button (use IconButton): ${tag.slice(0, 80)}`);
  }
  if (!inUiKit && /className=(?:"|\{`)dx-btn\b/.test(src)) out.push('hand-built dx-btn element (use Button or ButtonLink)');
  return out;
}
