// TEMPORARY keyboard probe (deleted before commit): Tab through a page and flag focus stops without a visible indicator
// or that land on hidden / off-screen elements.
import { chromium } from 'playwright-core';

const base = process.env.BASE ?? 'http://127.0.0.1:5291';
const styles = (process.env.STYLES ?? 'dashboard,swiss,flat,material,editorial,aurora,liquid-glass').split(',');
const themes = (process.env.THEMES ?? 'dark,light').split(',');
const widths = (process.env.WS ?? '1366,375').split(',');
const urls = (process.env.URLS ?? '/lab/call?n=6&ui=0,/lab/home?screen=home&state=few,/lab/home?screen=signin,/lab/admin').split(',');
const max = +(process.env.MAX ?? 80);
const browser = await chromium.launch({ channel: 'msedge' });
const agg = new Map();
for (const url of urls) for (const style of styles) for (const theme of themes) for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: +w, height: 860 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(([s, t]) => { localStorage.setItem('style', s); localStorage.setItem('theme', t); localStorage.setItem('lang', 'en'); }, [style, theme]);
  const page = await ctx.newPage();
  await page.goto(`${base}${url}${url.includes("?") ? "&" : "?"}theme=${theme}&lang=en`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  const seen = new Set();
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(40);
    const r = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const desc = `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}${el.getAttribute('data-testid') ? `[tid=${el.getAttribute('data-testid')}]` : ''}`;
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30);
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1.5 && !/rgba\(.*, 0\)$/.test(cs.outlineColor);
      const shadow = cs.boxShadow !== 'none';
      let hidden = '';
      if (rect.width < 2 || rect.height < 2) hidden = 'zero-size';
      else if (rect.bottom < 0 || rect.right < 0 || rect.left > innerWidth || rect.top > innerHeight) hidden = 'off-screen';
      for (let n = el; n; n = n.parentElement) {
        const c = getComputedStyle(n);
        if (c.visibility === 'hidden') hidden ||= 'visibility';
        if (parseFloat(c.opacity) < 0.05) hidden ||= 'opacity';
        if (n.getAttribute('aria-hidden') === 'true') hidden ||= 'aria-hidden';
        if (n.inert) hidden ||= 'inert';
      }
      const fv = el.matches(':focus-visible');
      return { desc, name, outline, shadow, hidden, fv, oc: cs.outlineColor, ow: cs.outlineWidth };
    });
    if (!r) continue;
    const key = r.desc + '|' + r.name;
    if (process.env.V) console.log('  ', key, r.hidden, r.outline, r.fv);
    if (seen.has(key)) break; // looped
    seen.add(key);
    const probs = [];
    if (!r.outline && !r.shadow) probs.push('NO-FOCUS-INDICATOR');
    if (!r.outline && r.shadow) probs.push('shadow-only');
    if (r.hidden) probs.push('HIDDEN:' + r.hidden);
    if (probs.length) {
      const k = `${url} | ${r.desc} "${r.name}" | ${probs.join(',')}`;
      const e = agg.get(k) ?? [];
      e.push(`${style}/${theme}/${w}`);
      agg.set(k, e);
    }
  }
  console.log('stops', url, style, theme, w, seen.size);
  await ctx.close();
}
await browser.close();
for (const [k, e] of [...agg.entries()].sort()) console.log(`${k} (${e.length}x: ${e.slice(0, 5).join(', ')})`);
