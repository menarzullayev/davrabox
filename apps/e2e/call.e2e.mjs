// End-to-end: two real users sign in through Keycloak (PKCE), one creates a passcode-protected
// meeting, the other joins, and both must see each other's video. Runs against the local dev
// stack (https://localhost:8443). Chromium is started with fake media devices so no hardware is needed.
// The self-signed Caddy certificate is accepted ONLY for this local test browser.
import { createUser, launchBrowser, openJoin } from './kc.mjs';

const BASE = process.env.E2E_BASE_URL ?? 'https://localhost:8443';
const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');

const SECRET = 'input[type=password], input[data-1p-ignore]'; // passcode fields are masked text inputs where the browser can mask (PR #143)
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${detail ? ' :: ' + detail : ''}`);
}

const browser = await launchBrowser();

async function newUser(username, password = PASSWORD) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', permissions: ['camera', 'microphone'] });
  await ctx.addInitScript(() => localStorage.setItem('skipPreJoin', '1'));
  const page = await ctx.newPage();
  if (process.env.E2E_DEBUG) page.on('response', (r) => { if (r.status() >= 400) console.log(`[${username}] HTTP ${r.status()} ${r.url().slice(0, 140)}`); });
  if (process.env.E2E_DEBUG) page.on('console', (m) => console.log(`[${username}] ${m.type()}: ${(m.text().length > 300 ? m.text().slice(0, 60) + ' … ' + m.text().slice(-220) : m.text())}`));
  await page.goto(BASE + '/app');
  // Since #292 /app goes straight to the sign-in page; a join link (or an older build) may still show the sign-in button first.
  const signInButton = page.getByRole('button', { name: /^(Sign in|Kirish|Ð’Ð¾Ð¹Ñ‚Ð¸)$/ });
  await page.locator('#username').or(signInButton).first().waitFor({ timeout: 30000 });
  if (await signInButton.isVisible()) await signInButton.click();
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 30000 });
  return { ctx, page };
}

let exitCode = 0;
try {
  // Both participants are plain members: organization admins must pass 2FA (see admin2fa.e2e.mjs).
  const second = await createUser();
  const admin = await newUser('user.demo'); // acts as host
  check('host (member) signs in via Keycloak and reaches the app', true);
  const user = await newUser(second.username, second.password);
  check('second member signs in via Keycloak and reaches the app', true);

  const title = `E2E ${Date.now()}`;
  const meetingPass = 'e2e-pass-123';
  await admin.page.getByTestId('new-meeting').click();
  await admin.page.fill('[data-testid=meeting-title]', title);
  await admin.page.locator('dialog[open]').locator(SECRET).fill(meetingPass);
  await admin.page.getByRole('button', { name: /Create|Yaratish|Ð¡Ð¾Ð·Ð´Ð°Ñ‚ÑŒ/ }).click();
  await admin.page.waitForSelector(`li:has-text("${title}")`);
  const code = (await admin.page.locator(`li:has-text("${title}") .code`).innerText()).replace(/\D/g, '');
  check('meeting created with an 11-digit code', /^[1-9]\d{10}$/.test(code), code);

  // Host joins by code (no passcode needed for the host).
  await openJoin(admin.page);
  await admin.page.fill('input[inputmode=numeric]', code);
  await admin.page.locator('[data-testid=join-form]').getByRole('button').click();
  await admin.page.waitForSelector('.call', { timeout: 20000 });

  // Wrong passcode is refused with a visible error, no call screen.
  await openJoin(user.page);
  await user.page.fill('input[inputmode=numeric]', code);
  // No "I have a passcode" toggle: the field appears by itself once the server answers that the meeting needs its passcode.
  check('the join card hides the passcode field until asked', (await user.page.locator('[data-testid=join-form]').locator(SECRET).count()) === 0);
  await user.page.locator('[data-testid=join-form]').getByRole('button').click();
  await user.page.locator('[data-testid=join-form]').locator(SECRET).waitFor({ timeout: 10000 });
  check('a protected meeting asks for its passcode on its own', true);
  await user.page.locator('[data-testid=join-form]').locator(SECRET).fill('definitely-wrong');
  await user.page.locator('[data-testid=join-form]').getByRole('button').click();
  await user.page.waitForSelector('[role=alert]', { timeout: 10000 });
  check('wrong passcode is rejected and shown to the user', (await user.page.locator('.call').count()) === 0);

  // Correct passcode joins.
  await user.page.locator('[data-testid=join-form]').locator(SECRET).fill(meetingPass);
  await user.page.locator('[data-testid=join-form]').getByRole('button').click();
  // The waiting room is on by default: the member waits, the host admits from the call screen.
  await user.page.waitForSelector('[data-testid=waiting]', { timeout: 20000 });
  check('with the correct passcode the member lands in the waiting room, not in the call', (await user.page.locator('.call').count()) === 0);
  await admin.page.waitForSelector('[data-testid=join-request]', { timeout: 20000 });
  await admin.page.locator('[data-testid=join-request] button[data-variant="primary"]').click();
  await user.page.waitForSelector('.call', { timeout: 30000 });
  check('after the host admits, the member joins the call', true);

  await admin.page.waitForTimeout(8000);
  if (process.env.E2E_DEBUG) for (const [w, p] of [['admin', admin.page], ['member', user.page]]) console.log(w, 'tiles=', await p.locator('.grid .tile').count(), 'err=', await p.locator('.error').allInnerTexts(), 'count=', await p.locator('[data-testid=count]').innerText());
  // Both sides must show two participants and a playing remote video.
  for (const [who, p] of [['admin', admin.page], ['member', user.page]]) {
    await p.waitForFunction(() => document.querySelectorAll('.grid .tile').length >= 2, null, { timeout: 30000 });
    const ok = await p
      .waitForFunction(
        () => Array.from(document.querySelectorAll('.grid .tile video')).filter((v) => v.videoWidth > 0 && !v.paused).length >= 2,
        null,
        { timeout: 30000 },
      )
      .then(() => true)
      .catch(() => false);
    check(`${who} sees two participants with live video`, ok);
  }
  // No role badge any more (owner request 2026-12-09): the host tools, such as the lock button, show who manages the meeting.
  const hostTools = await admin.page.getByTestId('lock').count();
  const memberTools = await user.page.getByTestId('lock').count();
  check('only the host has the host tools', hostTools === 1 && memberTools === 0);

  await admin.ctx.close();
  await user.ctx.close();
  await second.cleanup();
} catch (e) {
  console.log('FAILED  unexpected error :: ' + String(e).split('\n')[0]);
  exitCode = 1;
} finally {
  await browser.close();
}
if (results.some((r) => !r.ok)) exitCode = 1;
console.log(exitCode === 0 ? 'E2E: ALL PASSED' : 'E2E: FAILURES');
process.exit(exitCode);
