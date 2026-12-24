// TEMPORARY a11y sweep (deleted before commit).
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright-core';

const base = process.env.BASE ?? 'http://127.0.0.1:5291';
const styles = (process.env.STYLES ?? 'dashboard,swiss,flat,material,editorial,aurora,liquid-glass').split(',');
const themes = (process.env.THEMES ?? 'dark,light').split(',');
const vps = (process.env.VPS ?? '1366:uz,375:ru,1366:en').split(',').map((s) => s.split(':'));
const pages = (process.env.PAGES ?? 'call,home,admin').split(',');
const URLS = {
  call: '/lab/call?n=6&ui=0',
  callchat: '/lab/call?n=4&ui=0&panel=chat&unread=2',
  callpeople: '/lab/call?n=6&ui=0&panel=people&requests=1&hands=2',
  home: '/lab/home?screen=home&state=few',
  signin: '/lab/home?screen=signin',
  admin: '/lab/admin',
  styleguide: '/styleguide',
};
const browser = await chromium.launch({ channel: 'msedge' });
const agg = new Map();
for (const style of styles) for (const theme of themes) for (const [w, lang] of vps) for (const p of pages) {
  const ctx = await browser.newContext({ viewport: { width: +w, height: 860 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(([s, t, l]) => { localStorage.setItem('style', s); localStorage.setItem('theme', t); localStorage.setItem('lang', l); }, [style, theme, lang]);
  const page = await ctx.newPage();
  const u = URLS[p] ?? p;
  await page.goto(`${base}${u}${u.includes('?') ? '&' : '?'}lang=${lang}&theme=${theme}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  let r;
  try { r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze(); } catch (e) { console.log('ERR', p, e.message); await ctx.close(); continue; }
  for (const v of r.violations) {
    for (const n of v.nodes) {
      const key = `${p} | ${v.id} | ${n.target.join(' ')}`;
      const e = agg.get(key) ?? { impact: v.impact, combos: [], summary: (n.failureSummary ?? '').split('\n').slice(1, 2).join(' ').trim(), html: n.html.slice(0, 140) };
      e.combos.push(`${style}/${theme}/${w}/${lang}`);
      agg.set(key, e);
    }
  }
  process.stderr.write('.');
  await ctx.close();
}
await browser.close();
const out = [...agg.entries()].sort((a, b) => a[0].localeCompare(b[0]));
for (const [k, e] of out) console.log(`${e.impact} ${k} (${e.combos.length}x: ${e.combos.slice(0, 4).join(', ')})\n    ${e.summary}\n    ${e.html}`);
console.log(`\n${out.length} distinct issues`);
