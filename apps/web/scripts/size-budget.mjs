#!/usr/bin/env node
// Size budget: what a first visit of each route downloads (its chunk, the entry and every chunk they import statically,
// plus their CSS), gzip -9, against apps/web/size-budget.json. Fails when a route grows past its budget, so a heavy import
// that slips into the landing page or Home (the call SDK, an admin screen, a map) is caught in review, not on a phone.
//
//   pnpm --filter @davrabox/web build && node apps/web/scripts/size-budget.mjs
//   node apps/web/scripts/size-budget.mjs --json     (the numbers only)
//
// Raise a budget only on purpose, in the same PR, with the reason in the PR text.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const budget = JSON.parse(readFileSync(join(root, 'size-budget.json'), 'utf8'));
const report = JSON.parse(readFileSync(join(root, '.size-report.json'), 'utf8'));
const dist = join(root, 'dist');

const byFile = new Map(report.chunks.map((c) => [c.file, c]));
const entry = report.chunks.find((c) => c.isEntry && c.src === 'index.html') ?? report.chunks.find((c) => c.isEntry);
if (!entry) throw new Error('no entry chunk in .size-report.json');
const gz = new Map();
const gzip = (f) => {
  if (!gz.has(f)) gz.set(f, gzipSync(readFileSync(join(dist, f)), { level: 9 }).length);
  return gz.get(f);
};

/** Files of a first visit: the given chunks, their static imports, transitively, and their CSS. */
function firstLoad(start) {
  const files = new Set();
  const walk = (file) => {
    const c = byFile.get(file);
    if (!c || files.has(file)) return;
    files.add(file);
    c.css.forEach((s) => files.add(s));
    c.imports.forEach(walk);
  };
  start.forEach(walk);
  return files;
}

const rows = [];
for (const [route, { src, maxKb }] of Object.entries(budget.routes)) {
  // src: the route's lazy chunk (or several loaded one after the other, e.g. the app then the call screen); null = entry only.
  const start = [entry.file];
  const missing = [];
  for (const one of src === null ? [] : [src].flat()) {
    const c = report.chunks.find((x) => x.src === one);
    if (c) start.push(c.file);
    else missing.push(one);
  }
  if (missing.length) {
    rows.push({ route, error: `no chunk for ${missing.join(', ')}: renamed or no longer a lazy chunk? Update size-budget.json.` });
    continue;
  }
  let js = 0;
  let css = 0;
  for (const f of firstLoad(start)) (f.endsWith('.css') ? (css += gzip(f)) : (js += gzip(f)));
  rows.push({ route, kb: +((js + css) / 1024).toFixed(1), js: +(js / 1024).toFixed(1), css: +(css / 1024).toFixed(1), maxKb });
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 1));
  process.exit(0);
}
let failed = false;
console.log('First-load JS + CSS per route (gzip -9), against apps/web/size-budget.json:');
for (const r of rows) {
  if (r.error) {
    failed = true;
    console.log(`  FAIL ${r.route}: ${r.error}`);
    continue;
  }
  const over = r.kb > r.maxKb;
  failed ||= over;
  console.log(`  ${over ? 'FAIL' : 'ok  '} ${r.route.padEnd(10)} ${String(r.kb).padStart(6)} kB (js ${r.js}, css ${r.css})  budget ${r.maxKb} kB`);
}
if (failed) {
  console.log('\nA route is over its budget. Load the new code lazily (import() / React.lazy), or, if the growth is intended,');
  console.log('raise the number in apps/web/size-budget.json in this PR and say why.');
  process.exit(1);
}
