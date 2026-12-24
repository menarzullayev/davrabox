// End-to-end: a call outlives its media server. Two people are in a meeting; the server is stopped for 40 seconds and started
// again (what the monthly restart or a crash looks like, only longer). Both must come back by themselves, with the microphone
// as each left it, and see each other again. Needs the throw-away stack: it stops the container davra-e2e-livekit.
import { execFileSync } from 'node:child_process';
import { BASE, createUser, launchBrowser, newEnglishContext, openJoin } from './kc.mjs';

const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');
const MEDIA_SERVER = 'davra-e2e-livekit';
const DOWN_MS = 40_000;
const SECRET = 'input[type=password], input[data-1p-ignore]';
const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
const docker = (...a) => execFileSync('docker', a, { stdio: ['ignore', 'pipe', 'inherit'], timeout: 60_000 });

const browser = await launchBrowser();
async function login(username, password) {
  const ctx = await newEnglishContext(browser, { permissions: ['camera', 'microphone'] });
  await ctx.addInitScript(() => localStorage.setItem('skipPreJoin', '1'));
  const page = await ctx.newPage();
  await page.goto(BASE + '/app');
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 30000 });
  return page;
}
/** How many tiles show a picture that moved on within a second: a frozen last frame does not count. */
const moving = (page) =>
  page.evaluate(async () => {
    const live = () => [...document.querySelectorAll('.grid .tile video')].filter((v) => v.videoWidth > 0 && !v.paused);
    const before = new Map(live().map((v) => [v, v.getVideoPlaybackQuality().totalVideoFrames]));
    await new Promise((r) => setTimeout(r, 1000));
    return live().filter((v) => before.has(v) && v.getVideoPlaybackQuality().totalVideoFrames > before.get(v)).length;
  });
/** Seconds until both pictures move, or null. (Not waitForFunction: it takes the promise of an async predicate for a yes.) */
async function seesBoth(page, timeout) {
  const from = Date.now();
  while (Date.now() - from < timeout) {
    if ((await moving(page).catch(() => 0)) >= 2) return Math.round((Date.now() - from) / 1000);
    await page.waitForTimeout(500);
  }
  return null;
}
const micOff = (page) => page.evaluate(() => document.querySelector('[data-testid=mic]')?.getAttribute('data-off') !== null);

let second;
let stopped = false;
try {
  second = await createUser();
  const [host, member] = await Promise.all([login('user.demo', PASSWORD), login(second.username, second.password)]);
  const title = `Recovery ${Date.now()}`;
  await host.getByTestId('new-meeting').click();
  await host.fill('[data-testid=meeting-title]', title);
  await host.locator('dialog[open]').locator(SECRET).fill('back-again-1');
  await host.getByRole('button', { name: /Create/ }).click();
  const row = host.locator(`li:has-text("${title}")`);
  await row.waitFor({ timeout: 20000 });
  const code = (await row.locator('.code').innerText()).replace(/\D/g, '');
  const join = async (page) => {
    await openJoin(page);
    await page.fill('input[inputmode=numeric]', code);
    await page.locator('[data-testid=join-form]').getByRole('button').click();
  };
  await join(host);
  await host.waitForSelector('.call', { timeout: 20000 });
  await join(member);
  const secret = member.locator('[data-testid=join-form]').locator(SECRET);
  await secret.waitFor({ timeout: 10000 });
  await secret.fill('back-again-1');
  await member.locator('[data-testid=join-form]').getByRole('button').click();
  await host.waitForSelector('[data-testid=join-request]', { timeout: 20000 });
  await host.locator('[data-testid=join-request] button[data-variant="primary"]').click();
  await member.waitForSelector('.call', { timeout: 30000 });
  const both = await Promise.all([seesBoth(host, 40000), seesBoth(member, 40000)]);
  check('both are in the call and see each other', both.every((x) => x !== null), both.join());
  if (!(await micOff(member))) await member.getByTestId('mic').click();
  await member.waitForFunction(() => document.querySelector('[data-testid=mic]')?.getAttribute('data-off') !== null, null, { timeout: 10000 });
  const hostMic = await micOff(host);

  docker('stop', '-t', '2', MEDIA_SERVER);
  stopped = true;
  await host.waitForTimeout(DOWN_MS);
  const where = await Promise.all([host, member].map((p) => p.evaluate(() => location.pathname)));
  check('while the media server is away nobody is sent home', where.every((p) => p.includes(code)), where.join());
  const frozen = await Promise.all([moving(host), moving(member)]);
  check('and the other picture really stands still (the server is gone)', frozen.every((n) => n < 2), frozen.join());
  docker('start', MEDIA_SERVER);
  stopped = false;
  const back = await Promise.all([seesBoth(host, 90000), seesBoth(member, 90000)]);
  check('both come back by themselves and see each other again', back.every((x) => x !== null), `seconds: ${back.map((x) => x ?? 'never').join()}`);
  check('the microphones are as they were', (await micOff(member)) && (await micOff(host)) === hostMic);
} catch (e) {
  // The whole call log and the place: the first line alone does not say which click it was, or what lay over the button.
  check('unexpected error', false, `${String(e?.stack ?? e).slice(0, 1800)}`);
  for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) {
    await p.screenshot({ path: `${process.env.E2E_STACK_DIR ?? '.'}/call-recovery-${i}.png` }).catch(() => undefined);
    console.log(`page ${i}: ${new URL(p.url()).pathname} :: ${(await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
} finally {
  if (stopped) docker('start', MEDIA_SERVER);
  await second?.cleanup().catch(() => undefined);
  await browser.close();
}
const ok = results.length > 0 && results.every(Boolean);
console.log(ok ? 'E2E: ALL PASSED' : 'E2E: FAILURES');
process.exit(ok ? 0 : 1);
