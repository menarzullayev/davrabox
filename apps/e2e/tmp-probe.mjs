// TEMPORARY probe (deleted before commit).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'msedge' });
const ctx = await b.newContext({ viewport: { width: +(process.env.W ?? 1366), height: 860 } });
const style = process.env.STYLE ?? 'dashboard';
await ctx.addInitScript((s) => localStorage.setItem('style', s), style);
const p = await ctx.newPage();
p.on('console', (m) => m.type() === 'error' && console.log('console', m.type(), m.text().slice(0, 200)));
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto('http://127.0.0.1:5291' + (process.argv[2] ?? '/lab/call?n=6'), { waitUntil: 'networkidle' });
await p.waitForTimeout(1200);
if (process.env.JS) console.log(JSON.stringify(await p.evaluate(process.env.JS), null, 1));
else console.log((await p.locator('body').innerHTML()).slice(0, +(process.env.N ?? 3000)));
if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
await b.close();
