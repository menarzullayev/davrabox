// Layout guard: opens every lab screen (no backend, no sign-in) at real device widths and fails when the page scrolls
// sideways — the most common way a screen breaks on a small phone. Runs without Docker:
//   VITE_CALL_LAB=1 VITE_HOME_LAB=1 pnpm --filter @davrabox/web exec vite build --outDir dist-lab
//   node apps/e2e/layout.guard.mjs
// LAYOUT_FULL=1 runs the whole device matrix (both orientations, dark theme, 130% text) and also lists tap targets
// under 44px on touch screens (a report, not a failure). LAYOUT_ONLY=<substring> limits the screens,
// LAYOUT_SIZE=<names> the sizes (to run parts side by side, each with its own LAYOUT_PORT).
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.LAYOUT_PORT ?? 5251);
const BASE = `http://127.0.0.1:${PORT}`;
const FULL = process.env.LAYOUT_FULL === '1';
const ONLY = process.env.LAYOUT_ONLY ?? '';

const PHONES = [
  { name: '320', width: 320, height: 568, touch: true },
  { name: '360', width: 360, height: 740, touch: true },
];
const SIZES = FULL
  ? [
      ...PHONES,
      { name: '393', width: 393, height: 852, touch: true },
      { name: '412', width: 412, height: 915, touch: true },
      { name: '568land', width: 568, height: 320, touch: true },
      { name: '740land', width: 740, height: 360, touch: true },
      { name: '768', width: 768, height: 1024, touch: true },
      { name: '1024land', width: 1024, height: 768, touch: true },
      { name: '1280', width: 1280, height: 800 },
      { name: '1366', width: 1366, height: 768 },
      { name: '1920', width: 1920, height: 1080 },
      { name: '2560', width: 2560, height: 1440 },
    ]
  : [...PHONES, { name: '768', width: 768, height: 1024, touch: true }, { name: '1366', width: 1366, height: 768 }];
const WIDTHS = process.env.LAYOUT_SIZE?.split(',');
const VARIANTS = FULL
  ? [
      { lang: 'uz', theme: 'light' },
      { lang: 'ru', theme: 'dark' },
      { lang: 'ru', theme: 'light', font: 130 },
    ]
  : [{ lang: 'uz', theme: 'light' }, { lang: 'ru', theme: 'dark' }];

/** Every section of the HR side panel (apps/web/src/attendance/HrPage.tsx). */
const HR = ['checkin', 'history', 'requests', 'schedule', 'today', 'team', 'records', 'timesheet', 'roster', 'orders', 'files', 'people', 'departments', 'settings', 'shifts'];
const ADMIN = ['overview', 'settings', 'settings/security', 'settings/recording', 'audit', 'integrations', 'encryption'];
const HOME = ['few', 'many', 'long', 'empty', 'error', 'passcode', 'onboard', 'trial', 'expired'];
/** Screens: a lab address, and optionally the tabs to click through on it (each tab is checked). */
const SCREENS = [
  ...HOME.map((s) => ({ name: `home-${s}`, path: `/lab/home?screen=home&state=${s}` })),
  { name: 'blocked', path: '/lab/home?screen=blocked' },
  { name: 'signin', path: '/lab/home?screen=signin' },
  { name: 'signin-guest', path: '/lab/home?screen=signin&code=30812345678' },
  { name: 'waiting', path: '/lab/home?screen=waiting' },
  { name: 'prejoin', path: '/lab/home?screen=prejoin' },
  { name: 'call-2', path: '/lab/call?n=2&ui=0' },
  { name: 'call-8', path: '/lab/call?n=8&ui=0&long=1' },
  { name: 'call-share', path: '/lab/call?n=6&share=1&ui=0' },
  { name: 'call-chat', path: '/lab/call?n=6&panel=chat&ui=0' },
  { name: 'call-people', path: '/lab/call?n=12&panel=people&role=host&requests=2&ui=0' },
  ...ADMIN.map((s) => ({ name: `admin-${s.replace('/', '-')}`, path: `/lab/admin?shell=1#${s}` })),
  ...HR.map((s) => ({ name: `hr-${s}`, path: `/lab/hr?view=hr&role=all&section=${s}`, tabs: s === 'settings' })),
  ...['computer', 'android', 'iphone', 'update'].map((d) => ({ name: `gate-${d}`, path: `/lab/hr?view=gate&device=${d}` })),
  { name: 'dlg-photo', path: '/lab/hr?view=hr&role=admin&section=records', click: ['[data-testid=hr-rec-photo] >> nth=0'] },
  // Dialogs: opened by clicks (Playwright selectors, in order); each open dialog or sheet must fit the screen.
  { name: 'dlg-order', path: '/lab/hr?view=hr&role=admin&section=orders', click: ['[data-testid=order-add]'] },
  { name: 'dlg-order-doc', path: '/lab/hr?view=hr&role=admin&section=orders', click: ['[data-testid=order-open] >> nth=0'] },
  ...['e1', 'e2', 'e3', 'e1%23details', 'e2%23details', 'e1%23sheet'].map((x) => ({ name: `hr-file-${x.replaceAll('%23', '-')}`, path: `/lab/hr?view=hr&role=admin&section=files&tab=${x}` })),
  { name: 'dlg-required-docs', path: '/lab/hr?view=hr&role=admin&section=files', click: ['[data-testid=files-required]'] },
  { name: 'dlg-doc', path: '/lab/hr?view=hr&role=admin&section=files&tab=e1', click: ['[data-testid=doc-more] >> nth=0', '[data-testid=doc-edit]'] },
  { name: 'dlg-zone', path: '/lab/hr?view=hr&role=admin&section=settings', click: ['role=tab >> nth=1', '[data-testid=att-zone-add]'] },
  { name: 'dlg-add-user', path: '/lab/hr?view=hr&role=admin&section=people', click: ['[data-testid=add-user]', 'role=menuitem >> nth=0'] },
  { name: 'dlg-more', path: '/lab/home?screen=home&state=few', click: ['[data-testid=tab-more]'], phoneOnly: true },
  { name: 'dlg-account', path: '/lab/home?screen=home&state=few', click: ['[data-testid=account-menu]'] },
  { name: 'home-join', path: '/lab/home?screen=home&state=few', click: ['[data-testid=open-join]'] },
  { name: 'home-room', path: '/lab/home?screen=home&state=few', click: ['[data-testid=open-room]'] },
  { name: 'dlg-new-meeting', path: '/lab/home?screen=home&state=few', click: ['[data-testid=new-meeting]'] },
  { name: 'hr-employee', path: '/lab/hr?view=hr&role=employee' },
  { name: 'hr-empty', path: '/lab/hr?view=hr&role=all&empty=1' },
  { name: 'gate', path: '/lab/hr?view=gate' },
  { name: 'checkin-done', path: '/lab/hr?view=hr&role=employee&section=checkin&came=1' },
  { name: 'platform', path: '/lab/hr?view=platform' },
  { name: 'platform-open', path: '/lab/hr?view=platform', click: ['[data-testid=sa-expand] >> nth=1'] },
  { name: 'hr-records-empty', path: '/lab/hr?view=hr&role=admin&section=records&empty=1' },
  { name: 'platform-today', path: '/lab/hr?view=platform', click: ['role=tab >> nth=1'] },
  { name: 'platform-accounts', path: '/lab/hr?view=platform#accounts' },
  { name: 'platform-requests', path: '/lab/hr?view=platform#requests' },
  { name: 'hr-owner', path: '/lab/hr?view=hr&role=admin&section=today&owner=1' },
  { name: 'kiosk', path: '/lab/hr?view=kiosk' },
  { name: 'kiosk-pair', path: '/lab/hr?view=kiosk&mode=pair' },
].filter((s) => !ONLY || s.name.includes(ONLY));

/** Runs in the page: how far the document scrolls sideways, and the widest elements that stick out past the viewport. */
function measure() {
  const vw = document.documentElement.clientWidth;
  const sw = document.scrollingElement.scrollWidth;
  const clips = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX) || s.position === 'fixed') return true;
    }
    return false;
  };
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;
  const wide = [];
  if (sw > vw + 1) {
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= vw + 1 || clips(el)) continue;
      wide.push(`${name(el)} right=${Math.round(r.right)}`);
      if (wide.length >= 6) break;
    }
  }
  const small = [];
  if (matchMedia('(pointer: coarse)').matches) {
    for (const el of document.querySelectorAll('button, a[href], [role="button"], [role="tab"], input[type="checkbox"], input[type="radio"], select, summary')) {
      // A check box or switch is as big as its label row (the kit's .dx-check / .dx-switch are labels).
      const hit = el.tagName === 'INPUT' ? (el.closest('label') ?? el) : el;
      const r = hit.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (el.matches('.hm-skip, .dx-sr-only') || r.width === 0 || r.height === 0 || s.visibility === 'hidden' || el.closest('[inert],[aria-hidden="true"]')) continue;
      if (el.tagName === 'A' && s.display === 'inline') continue; // links inside running text
      if (r.width < 43.5 || r.height < 43.5) small.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}"`);
    }
  }
  const vh = window.innerHeight;
  const off = [];
  for (const el of document.querySelectorAll('dialog[open], .dx-sheet, .dx-popover')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.top < -1 || r.left < -1 || r.bottom > vh + 1 || r.right > vw + 1) off.push(`${name(el)} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  // Buttons: none may lie on another one, lose part of its label or be cut at the edge of the screen. Floating bars (fixed or
  // sticky) pass over the content while it scrolls, so a pair counts only when both are in the same layer.
  const layer = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) if (/(fixed|sticky)/.test(getComputedStyle(p).position) || p.matches('dialog, [popover]')) return p;
    return null;
  };
  const scroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true;
    return false;
  };
  const top = [...document.querySelectorAll('dialog[open]')].pop() ?? document;
  const buttons = [...top.querySelectorAll('button, a.dx-btn, [role="tab"], [role="combobox"]')]
    .filter((el) => !el.closest('[inert],[aria-hidden="true"],.dx-sr-only') && (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true, opacityProperty: true })))
    .map((el) => ({ el, r: el.getBoundingClientRect(), l: layer(el) }))
    .filter(({ r }) => r.width > 4 && r.height > 4);
  const say = ({ el, r }) => `"${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 28)}" ${name(el)} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  const btn = [];
  buttons.forEach((a, i) => {
    if ((a.r.right > vw + 1 || a.r.left < -1) && !scroller(a.el)) btn.push(`cut at the edge: ${say(a)}`);
    if (a.el.scrollWidth > a.el.clientWidth + 2 && getComputedStyle(a.el).textOverflow !== 'ellipsis' && a.el.matches('button, a.dx-btn') && a.r.width > 48 /* an icon button with a count badge */) btn.push(`label wider than the button: ${say(a)}`);
    for (const b of buttons.slice(i + 1)) {
      if (a.l !== b.l || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2 && !scroller(a.el) && !scroller(b.el)) btn.push(`overlap ${Math.round(w)}x${Math.round(h)}: ${say(a)} / ${say(b)}`);
    }
  });
  return { vw, sw, wide, small: [...new Set(small)], off, btn: btn.slice(0, 6) };
}

const server = spawn(process.execPath, [join(here, 'serve-dist.mjs')], {
  env: { ...process.env, PORT: String(PORT), DIST_DIR: process.env.DIST_DIR ?? join(here, '..', 'web', 'dist-lab') },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((ok, fail) => {
  server.stdout.once('data', ok);
  server.once('exit', (code) => fail(new Error(`serve-dist.mjs exited (${code}); is port ${PORT} taken? Set LAYOUT_PORT.`)));
});

// Like kc.mjs (which needs Keycloak): Chromium in CI, the installed Edge locally, or CHROMIUM_PATH.
const which = process.env.E2E_BROWSER ?? (process.env.CI ? 'chromium' : 'msedge');
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : which === 'chromium' ? {} : { channel: which });
const failures = [];
const smallTargets = new Map();
let checks = 0;
try {
  for (const size of SIZES.filter((s) => !WIDTHS || WIDTHS.includes(s.name))) {
    for (const v of VARIANTS) {
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: !!size.touch && size.width < 1024, hasTouch: !!size.touch, reducedMotion: 'reduce', colorScheme: v.theme });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => failures.push(`page error ${page.url()}: ${e.message}`));
      for (const screen of SCREENS) {
        const sep = screen.path.includes('?') ? '&' : '?';
        const [p, hash = ''] = screen.path.split('#');
        await page.goto(`${BASE}${p}${sep}lang=${v.lang}&theme=${v.theme}${hash ? `#${hash}` : ''}`, { waitUntil: 'networkidle' });
        if (v.font) await page.addStyleTag({ content: `html{font-size:${v.font}%}` });
        await page.waitForTimeout(150);
        if (screen.phoneOnly && size.width >= 640) continue;
        let missing = '';
        for (const sel of screen.click ?? []) {
          const el = page.locator(sel).first();
          if (!(await el.isVisible().catch(() => false))) {
            missing = sel;
            break;
          }
          await el.click();
          await page.waitForTimeout(250);
        }
        if (missing) {
          failures.push(`${screen.name} @${size.name} ${v.lang}: "${missing}" not found or hidden (the guard's click list is out of date, or the control is unreachable)`);
          continue;
        }
        const tabs = screen.tabs ? await page.getByRole('tab').all() : [null];
        for (let i = 0; i < tabs.length; i++) {
          if (tabs[i]) {
            await tabs[i].click();
            await page.waitForTimeout(200);
          }
          const label = `${screen.name}${tabs[i] ? `/tab${i}` : ''} @${size.name} ${v.lang}/${v.theme}${v.font ? `/${v.font}%` : ''}`;
          const m = await page.evaluate(measure);
          checks++;
          if (m.sw > m.vw + 1) failures.push(`${label}: page is ${m.sw}px wide in a ${m.vw}px viewport\n    ${m.wide.join('\n    ')}`);
          if (m.off.length) failures.push(`${label}: a dialog or menu sticks out of the ${m.vw}px screen\n    ${m.off.join('\n    ')}`);
          if (m.btn.length) failures.push(`${label}: buttons\n    ${m.btn.join('\n    ')}`);
          for (const s of m.small) {
            const k = `${screen.name}: ${s}`;
            smallTargets.set(k, [...new Set([...(smallTargets.get(k) ?? []), size.name])]);
          }
        }
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  server.kill();
}

if (FULL && smallTargets.size) {
  console.log(`\nTap targets under 44px on touch screens (${smallTargets.size}):`);
  for (const [k, s] of smallTargets) console.log(`  ${k} @${s.join(',')}`);
}
console.log(`\n${checks} screen checks, ${failures.length} failing.`);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
