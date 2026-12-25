// End-to-end: meetings "like Zoom" through the real UI (owner decision 2026-12-22, personal accounts of #311).
//  1. A new person signs up on /signup, lands on the meetings home of a personal account (no organisation or admin
//     surfaces), schedules a meeting and copies its link, then starts an instant meeting and copies the invite link.
//  2. Guests without an account join by the link and by a typed code, wait, are admitted, see the host and are seen, chat
//     both ways; the host ends the meeting for everyone.
//  3. Another personal account joins the "for everyone" meeting under its own name.
//  4. An organisation member makes a "Only my organisation" meeting: the personal account and a guest are refused with the
//     clear message, a member of the same organisation gets in.
import { randomBytes } from 'node:crypto';
import { BASE, createUser, launchBrowser, newEnglishContext, openJoin } from './kc.mjs';
import { listOptions, pickOption } from './pick.mjs';

const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');

const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
const MEDIA = ['camera', 'microphone', 'clipboard-read', 'clipboard-write'];
// "Only my organisation" refused from outside (errOrgOnly in apps/web/src/i18n.en.ts).
const ORG_ONLY = /only for members of its organisation/i;
const REFUSAL = '[data-testid=signin-join-form] .dx-field__error, [data-testid=signin-join-form] [role=alert]';
const CODE_IN_LINK = /\/j\/(\d{11,12})(?:[#?]|$)/;

const browser = await launchBrowser();
const contexts = [];
const cleanups = [];

async function context({ skipPreJoin = true } = {}) {
  const ctx = await newEnglishContext(browser, { permissions: MEDIA });
  if (skipPreJoin) await ctx.addInitScript(() => localStorage.setItem('skipPreJoin', '1'));
  contexts.push(ctx);
  const page = await ctx.newPage();
  if (process.env.E2E_DEBUG) page.on('response', (r) => r.status() >= 400 && console.log(`HTTP ${r.status()} ${r.url().slice(0, 140)}`));
  return { ctx, page };
}

/** Signs up a new personal account through /signup and the identity provider's sign-in; returns the page on the home screen. */
async function signUp(name) {
  const { ctx, page } = await context();
  const tag = randomBytes(5).toString('hex');
  // A domain of its own per account: the sign-up limit counts addresses per domain and hour.
  const email = `e2e.${tag}@${tag}.sammeet-e2e.test`;
  const password = `Su-${randomBytes(12).toString('base64url')}`;
  await page.goto(BASE + '/signup');
  await page.getByTestId('su-name').fill(name);
  await page.getByTestId('su-email').fill(email);
  await page.getByTestId('su-password').fill(password);
  await page.getByTestId('su-terms').check();
  await page.getByTestId('su-submit').click();
  // The proof of work runs in the browser, the account is made, then the sign-in page opens with the address filled in.
  await page.waitForSelector('#password', { timeout: 60000 });
  const hinted = await page.locator('#username').inputValue().catch(() => '');
  if (hinted.toLowerCase() !== email) await page.fill('#username', email);
  await page.fill('#password', password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 45000 });
  cleanups.push(() => deleteAccount(email));
  return { ctx, page, email, name };
}

/** Signs an existing account in (the dev realm's users and throw-away members of "demo"). */
async function login(username, password) {
  const { ctx, page } = await context();
  await page.goto(BASE + '/app');
  const signInButton = page.getByRole('button', { name: /^(Sign in|Kirish|Войти)$/ });
  await page.locator('#username').or(signInButton).first().waitFor({ timeout: 30000 });
  if (await signInButton.isVisible()) await signInButton.click();
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 30000 });
  return { ctx, page };
}

/** Removes a signed-up account from the identity provider (its personal workspace stays in the throw-away database). */
async function deleteAccount(email) {
  const { adminHeaders, KC } = await import('./kc.mjs');
  const h = await adminHeaders();
  const found = await (await fetch(`${KC}/admin/realms/davrabox/users?email=${encodeURIComponent(email)}&exact=true`, { headers: h })).json();
  for (const u of Array.isArray(found) ? found : []) await fetch(`${KC}/admin/realms/davrabox/users/${u.id}`, { method: 'DELETE', headers: h });
}

async function setGuestPolicy(admin, value) {
  await admin.page.goto(BASE + '/admin');
  await admin.page.waitForSelector('.adm-content', { timeout: 20000 });
  await admin.page.evaluate(() => {
    history.pushState({}, '', '/admin/settings/security');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await admin.page.waitForSelector('[data-testid=guest-policy]', { timeout: 15000 });
  await pickOption(admin.page, '[data-testid=guest-policy]', value);
  await admin.page.getByTestId('pol-save').click();
  await admin.page.waitForSelector('[role=status]:has-text("aved"), [role=status]:has-text("aqlandi"), [role=status]:has-text("охранено")', { timeout: 15000 });
}

const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());
const codeFromCall = (page) => /\/m\/(\d{11,12})/.exec(page.url())?.[1] ?? '';

/** Types a code into the home screen's join card and presses Join. */
async function joinByCode(page, code) {
  await openJoin(page);
  await page.locator('[data-testid=join-form] input[inputmode=numeric]').fill(code);
  await page.locator('[data-testid=join-form]').getByRole('button').click();
}

/** A guest (no account) with a meeting page open on the first screen: name, Join, the waiting room. */
async function guestAsks(page, name) {
  await page.waitForSelector('[data-testid=signin-join-form]', { timeout: 30000 });
  await page.getByTestId('guest-name').fill(name);
  await page.getByTestId('guest-go').click();
}

/** The host admits the waiting request that carries `name`. */
async function admit(host, name) {
  const req = host.locator('[data-testid=join-request]').filter({ hasText: name });
  await req.waitFor({ timeout: 30000 });
  await req.locator('button[data-variant="primary"]').first().click();
}

const liveVideos = (page, n) =>
  page
    .waitForFunction((k) => Array.from(document.querySelectorAll('.grid .tile video')).filter((v) => v.videoWidth > 0 && !v.paused).length >= k, n, { timeout: 30000 })
    .then(() => true)
    .catch(() => false);

let exit = 0;
let admin;
try {
  // ---- 1. Sign-up of a personal account --------------------------------------------------------------------------------
  const host = await signUp('Zarina Host');
  check('a new person signs up on /signup and lands on the meetings home', true, host.email);
  check('the personal account has no admin console and no attendance', (await host.page.getByTestId('admin-link').count()) === 0 && (await host.page.getByTestId(/^hr-nav-/).count()) === 0);
  check('the home screen offers Start now and Schedule', (await host.page.getByTestId('start-now').count()) === 1 && (await host.page.getByTestId('schedule-meeting').count()) === 1);

  // The full form: a personal account has no "only my organisation", every meeting is for everyone.
  await host.page.getByTestId('new-meeting').click();
  const choices = await listOptions(host.page, '[data-testid=guest-mode]');
  check('a personal account is offered only "for everyone" choices', choices.join() === 'waiting_room,open', choices.join());
  await host.page.keyboard.press('Escape');
  await host.page.locator('dialog[open]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => undefined);

  // A scheduled meeting: created, listed, its link copied.
  const scheduled = `Planning ${Date.now()}`;
  await host.page.getByTestId('schedule-meeting').click();
  await host.page.fill('[data-testid=meeting-title]', scheduled);
  await host.page.getByTestId('new-meeting-submit').click();
  const row = host.page.locator('li.hm-row').filter({ hasText: scheduled });
  await row.waitFor({ timeout: 20000 });
  const schedCode = (await row.locator('.code').innerText()).replace(/\D/g, '');
  check('the scheduled meeting is in the list with its code', /^\d{11,12}$/.test(schedCode), schedCode);
  await row.getByRole('button', { name: 'Copy link' }).click();
  await host.page.waitForSelector('text=Link copied', { timeout: 10000 });
  const schedLink = await clipboard(host.page);
  check('"Copy link" copies the join link of the scheduled meeting', CODE_IN_LINK.exec(schedLink)?.[1] === schedCode, schedLink);

  // An instant meeting: Start now goes straight into the call; the invite link is copied there.
  await host.page.getByTestId('start-now').click();
  await host.page.waitForSelector('.call', { timeout: 30000 });
  await host.page.waitForURL(/\/m\/\d+\/call/, { timeout: 15000 });
  const code = codeFromCall(host.page);
  check('Start now opens the call of a new meeting', /^\d{11,12}$/.test(code), code);
  const invite = host.page.getByTestId('invite-copy-link').first();
  await invite.waitFor({ timeout: 15000 });
  const shownCode = (await host.page.getByTestId('invite-code').first().innerText()).replace(/\D/g, '');
  await invite.click();
  await host.page.waitForSelector('[data-testid=invite-status]:has-text("copied")', { state: 'attached', timeout: 10000 });
  const link = await clipboard(host.page);
  check('the call shows the code and copies the invite link', shownCode === code && CODE_IN_LINK.exec(link)?.[1] === code, `${shownCode} ${link}`);

  // ---- 2. Guests by link and by a typed code -----------------------------------------------------------------------------
  const g1 = await context({ skipPreJoin: false });
  await g1.page.goto(link);
  await g1.page.waitForSelector('[data-testid=signin-join-form]', { timeout: 30000 });
  const prefilled = (await g1.page.locator('[data-testid=signin-join-form] input[inputmode=numeric]').inputValue()).replace(/\D/g, '');
  check('the copied link opens the guest form with the code filled in', prefilled === code, prefilled);
  await guestAsks(g1.page, 'Guest Link');
  await g1.page.waitForSelector('[data-testid=waiting]', { timeout: 20000 });
  check('the guest from the link waits in the waiting room', (await g1.page.locator('.call').count()) === 0);

  const g2 = await context({ skipPreJoin: false });
  await g2.page.goto(BASE + '/');
  await g2.page.locator('[data-testid=landing-join] input').fill(code);
  await g2.page.locator('[data-testid=landing-join]').getByRole('button').click();
  await guestAsks(g2.page, 'Guest Code');
  await g2.page.waitForSelector('[data-testid=waiting]', { timeout: 20000 });
  check('a guest who types the code on the home page also waits', (await g2.page.locator('.call').count()) === 0);

  await admit(host.page, 'Guest Link');
  await g1.page.waitForSelector('.call', { timeout: 30000 });
  await admit(host.page, 'Guest Code');
  await g2.page.waitForSelector('.call', { timeout: 30000 });
  check('after the host admits, both guests are in the call', true);
  check('the host sees both guests with live video', await liveVideos(host.page, 3));
  check('a guest sees the host and the other guest with live video', await liveVideos(g1.page, 3));
  const hostTiles = (await host.page.locator('.tile[data-identity]').allInnerTexts()).join(' | ');
  check('the host sees the guests by name', /Guest Link/.test(hostTiles) && /Guest Code/.test(hostTiles), hostTiles.replace(/\s+/g, ' '));
  const guestTiles = (await g1.page.locator('.tile[data-identity]').allInnerTexts()).join(' | ');
  check('the guest sees the host by name', /Zarina Host/.test(guestTiles), guestTiles.replace(/\s+/g, ' '));

  await host.page.getByTestId('chat-toggle').click();
  await g1.page.getByTestId('chat-toggle').click();
  await g1.page.getByTestId('chat-input').fill('Salom from the guest');
  await g1.page.getByTestId('chat-input').press('Enter');
  await host.page.waitForSelector('[data-testid=chat-line]:has-text("Salom from the guest")', { timeout: 20000 });
  check('a guest writes in the chat and the host receives it', true);
  await host.page.getByTestId('chat-input').fill('Welcome, guest');
  await host.page.getByTestId('chat-input').press('Enter');
  await g1.page.waitForSelector('[data-testid=chat-line]:has-text("Welcome, guest")', { timeout: 20000 });
  check('the host answers in the chat and the guest receives it', true);

  // ---- 3. Another personal account joins under its own name --------------------------------------------------------------
  const other = await signUp('Bekzod Personal');
  check('a second person signs up', true, other.email);
  await joinByCode(other.page, code);
  await other.page.waitForSelector('[data-testid=waiting]', { timeout: 20000 });
  check('a signed-in person from another account waits like a guest', (await other.page.locator('.call').count()) === 0);
  await admit(host.page, 'Bekzod Personal');
  await other.page.waitForSelector('.call', { timeout: 30000 });
  await host.page.waitForFunction(() => document.querySelectorAll('.grid .tile').length >= 4, null, { timeout: 30000 }).catch(() => undefined);
  const withOther = (await host.page.locator('.tile[data-identity]').allInnerTexts()).join(' | ');
  check('the host sees the other account under its own name', /Bekzod Personal/.test(withOther), withOther.replace(/\s+/g, ' '));

  // The host ends the meeting for everyone.
  await host.page.getByTestId('leave').click();
  await host.page.getByTestId('end-for-all').click();
  await host.page.waitForSelector('.home', { timeout: 30000 });
  await g1.page.waitForSelector('[data-testid=signin]', { timeout: 30000 });
  await g2.page.waitForSelector('[data-testid=signin]', { timeout: 30000 });
  await other.page.waitForSelector('.home', { timeout: 30000 });
  const g1Notice = await g1.page.getByTestId('signin-notice').innerText().catch(() => '');
  check('ending the meeting sends everyone out; the guests are told it ended', g1Notice.length > 0, g1Notice);

  // ---- 4. "Only my organisation" ----------------------------------------------------------------------------------------
  admin = await login('admin.demo', PASSWORD);
  await setGuestPolicy(admin, 'open');
  const org = await login('user.demo', PASSWORD);
  const orgTitle = `Org only ${Date.now()}`;
  await org.page.getByTestId('new-meeting').click();
  await org.page.fill('[data-testid=meeting-title]', orgTitle);
  const orgChoices = await listOptions(org.page, '[data-testid=guest-mode]');
  check('an organisation member is offered "only my organisation" and "for everyone"', orgChoices.join() === 'off,waiting_room,open', orgChoices.join());
  await pickOption(org.page, '[data-testid=guest-mode]', 'off');
  await org.page.getByTestId('new-meeting-start').click();
  await org.page.waitForURL(/\/m\/\d+\/call/, { timeout: 30000 });
  await org.page.waitForSelector('.call', { timeout: 30000 });
  const orgCode = codeFromCall(org.page);

  await joinByCode(other.page, orgCode);
  const refusedText = await other.page
    .getByText(ORG_ONLY)
    .first()
    .innerText({ timeout: 15000 })
    .catch(() => '');
  check('a personal account is refused with "only for members of its organisation"', ORG_ONLY.test(refusedText) && (await other.page.locator('.call, [data-testid=waiting]').count()) === 0, refusedText);

  const g3 = await context({ skipPreJoin: false });
  await g3.page.goto(`${BASE}/j/${orgCode}`);
  await guestAsks(g3.page, 'Outside Guest');
  await g3.page.waitForSelector(REFUSAL, { timeout: 15000 });
  const guestRefusal = await g3.page.locator(REFUSAL).first().innerText();
  check('a guest is refused with the same clear message', ORG_ONLY.test(guestRefusal) && (await g3.page.locator('.call, [data-testid=waiting]').count()) === 0, guestRefusal);

  const colleague = await createUser();
  cleanups.push(colleague.cleanup);
  const mate = await login(colleague.username, colleague.password);
  await joinByCode(mate.page, orgCode);
  await mate.page.waitForSelector('[data-testid=waiting], .call', { timeout: 20000 });
  if (await mate.page.locator('[data-testid=waiting]').count()) await admit(org.page, 'E2E User');
  await mate.page.waitForSelector('.call', { timeout: 30000 });
  check('a member of the same organisation gets in', await liveVideos(mate.page, 2));
} catch (e) {
  check('unexpected error', false, String(e).split('\n')[0]);
  exit = 1;
} finally {
  try {
    if (admin) await setGuestPolicy(admin, 'off'); // leave the organisation the way it was
  } catch {
    /* best effort */
  }
  for (const c of cleanups) await c().catch(() => undefined);
  for (const c of contexts) await c.close().catch(() => undefined);
  await browser.close();
}
const failed = results.filter((x) => !x).length;
console.log(failed === 0 && exit === 0 ? `MEETINGS E2E: ALL PASSED (${results.length})` : 'MEETINGS E2E: FAILURES');
process.exit(failed === 0 && exit === 0 ? 0 : 1);
