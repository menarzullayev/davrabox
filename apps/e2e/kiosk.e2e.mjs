// End-to-end: the office attendance kiosk (/kiosk) against the real API, database, object storage and Keycloak.
//  1. An organization admin adds a member as an employee and uploads a reference photo (consent ticked).
//  2. The admin creates a kiosk for a zone; the pairing code is shown once and pairs a fresh browser at /kiosk.
//  3. An unknown face is refused with the "did not match" text and the kiosk is ready again.
//  4. A known face checks in: the kiosk greets the employee by name, and the admin's "Today overview" counts one more present.
//     The overview also lists them under "Arrived" with the kiosk as the source.
//  5. A face the service is not sure about: the kiosk asks "who are you", the person picks their name; having come already, they are
//     told when, and nothing new is recorded.
//  6. The API is briefly unreachable: a start that failed retries by itself, and a check-in that failed works once the API is back.
//  7. A revoked kiosk goes back to the pairing screen and says why.
// The face service is the e2e stub (apps/e2e/face-stub.mjs, started by ci-stack.sh): the fake camera plays a real face turning
// (face-camera.mjs) so the on-device guidance lets frames through, and the stub decides who the "face" is; the API, the encrypted gallery and the kiosk page are the real ones.
import { randomBytes } from 'node:crypto';
import { faceCameraClip } from './face-camera.mjs';
import { BASE, createUser, launchBrowser, newEnglishContext } from './kc.mjs';

const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');
const FACE = process.env.E2E_FACE_STUB_URL ?? 'http://127.0.0.1:58090';

const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
/** What the stub answers to the next identifications: "last" (the last enrolled photo), "confirm" (not sure) or "unknown". */
async function faceMode(identify) {
  const r = await fetch(`${FACE}/__e2e/mode`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.FACE_SERVICE_TOKEN}` }, body: JSON.stringify({ identify }) });
  if (!r.ok) throw new Error(`face stub mode: ${r.status}`);
}

const yes = (p) => p.then(() => true, () => false);
const camera = await faceCameraClip();
const browser = await launchBrowser([`--use-file-for-fake-video-capture=${camera.path}`]);

async function signIn(username, password) {
  const ctx = await newEnglishContext(browser);
  await ctx.addInitScript(() => localStorage.setItem('skipPreJoin', '1'));
  const page = await ctx.newPage();
  // The app's bearer token, taken from its own API calls, for the few set-up steps done through the API (the zone).
  let bearer = null;
  page.on('request', (r) => {
    const h = r.headers()['authorization'];
    if (h && r.url().includes('/api/v1/')) bearer = h;
  });
  await page.goto(BASE + '/app');
  const signInButton = page.getByRole('button', { name: /^(Sign in|Kirish|Войти)$/ });
  await page.locator('#username').or(signInButton).first().waitFor({ timeout: 30000 });
  if (await signInButton.isVisible()) await signInButton.click();
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 30000 });
  const api = async (method, path, body) => {
    for (let i = 0; !bearer && i < 50; i++) await page.waitForTimeout(200);
    return page.evaluate(
      async ({ method, path, body, bearer }) => {
        const r = await fetch('/api' + path, { method, headers: { Authorization: bearer, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const text = await r.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* empty */
        }
        return { status: r.status, json };
      },
      { method, path, body, bearer },
    );
  };
  return { ctx, page, api };
}
const go = (page, path) => page.evaluate((h) => { history.pushState({}, '', h); window.dispatchEvent(new PopStateEvent('popstate')); }, path);
/** The app's dropdown is a listbox, not a native select: open it and click the option with this value. */
async function choose(page, trigger, value) {
  await trigger.waitFor({ timeout: 15000 });
  await trigger.click();
  const opt = page.locator(`[role=option][data-value="${value}"]`);
  await opt.waitFor({ timeout: 10000 }).catch(async (e) => {
    console.log('  options:', JSON.stringify(await page.locator('[role=option]').allInnerTexts()).slice(0, 500));
    throw e;
  });
  await opt.click();
}
const tab = (page, name) => page.getByRole('tab', { name }).click();

const tag = randomBytes(3).toString('hex');
const empName = `Kiosk ${tag}`;
const person = await createUser({ firstName: 'Kiosk', lastName: tag });
let exit = 0;
let admin = null;
let zoneId = null;
let employeeId = null;
try {
  // The member signs in once: the database learns about a person at their first sign-in.
  const first = await signIn(person.username, person.password);
  await first.ctx.close();

  admin = await signIn('admin.demo', PASSWORD);
  const zone = await admin.api('POST', '/v1/admin/attendance/zones', { name: `E2E office ${tag}`, lat: 41.3111, lng: 69.2797, radiusM: 150 });
  zoneId = zone.json?.id ?? null;
  check('set-up: a zone is created', zone.status === 201 || zone.status === 200, `status=${zone.status}`);

  // 1. Employee and reference photo, through the admin console.
  await admin.page.goto(BASE + '/admin');
  await admin.page.waitForSelector('.adm-content', { timeout: 20000 });
  await go(admin.page, '/hr/settings');
  await admin.page.waitForSelector('[data-testid=admin-attendance]', { timeout: 15000 });
  // The member's id from the admin API (by e-mail): the select lists people by display name, which another suite may share.
  const found = await admin.api('GET', `/v1/admin/users?search=${encodeURIComponent(person.username)}&limit=10`);
  const userId = found.json?.items?.find((u) => String(u.email).startsWith(person.username))?.id;
  if (!userId) throw new Error(`member not listed by the admin API: ${found.status} ${JSON.stringify(found.json)?.slice(0, 300)}`);
  await choose(admin.page, admin.page.locator('.board__tools:has([data-testid=att-add-member]) .dx-select__control'), userId);
  await admin.page.getByTestId('att-add-member').click();
  const row = admin.page.locator(`[data-testid=att-employee]:has-text("${empName}")`);
  await row.waitFor({ timeout: 10000 });
  check('the admin adds the member as an employee', true);

  await row.getByTestId('row-more').click();
  await admin.page.getByTestId('att-photos-open').click();
  const dlg = admin.page.locator('dialog[open]');
  await dlg.waitFor({ timeout: 5000 });
  check('the upload stays disabled until consent is ticked', await admin.page.getByTestId('att-upload').isDisabled());
  const jpeg = Buffer.from(
    await admin.page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 320;
      const g = c.getContext('2d');
      g.fillStyle = '#d9a37a';
      g.fillRect(0, 0, 320, 320);
      for (let i = 0; i < 400; i++) {
        g.fillStyle = `hsl(${Math.random() * 360},50%,50%)`;
        g.fillRect(Math.random() * 320, Math.random() * 320, 6, 6);
      }
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    }),
    'base64',
  );
  await admin.page.getByTestId('att-consent').check({ force: true });
  await dlg.locator('input[type=file]').setInputFiles({ name: 'face.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await admin.page.getByTestId('att-upload').click();
  await admin.page.locator('[data-testid=att-photo]').first().waitFor({ timeout: 20000 });
  check('a reference photo is enrolled and listed with its consent', (await admin.page.locator('[data-testid=att-photo]').count()) === 1);
  await admin.page.keyboard.press('Escape');
  await admin.page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 5000 });
  employeeId = (await admin.api('GET', '/v1/admin/attendance/employees')).json?.items?.find((e) => e.displayName === empName)?.id ?? null;

  // 2. Kiosk and pairing.
  const kioskName = `E2E kiosk ${tag}`;
  await tab(admin.page, 'Kiosks');
  await admin.page.getByTestId('att-kiosk-add').click();
  await admin.page.getByTestId('att-kiosk-name').fill(kioskName);
  await choose(admin.page, admin.page.getByTestId('att-kiosk-zone'), zoneId);
  await admin.page.getByTestId('att-kiosk-create').click();
  const code = (await admin.page.getByTestId('att-kiosk-code').innerText({ timeout: 10000 })).trim();
  check('a new kiosk shows a one-time pairing code', /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(code), code);
  await admin.page.locator('dialog[open]').getByRole('button').last().click();

  const kctx = await newEnglishContext(browser, { permissions: ['camera'] });
  const kiosk = await kctx.newPage();
  await kiosk.goto(BASE + '/kiosk');
  await kiosk.getByTestId('kiosk-code').fill('ABCD-2345');
  await kiosk.getByTestId('kiosk-pair').click();
  const badCode = await yes(kiosk.getByText('The code is wrong, already used or expired', { exact: false }).waitFor({ timeout: 10000 }));
  check('a wrong pairing code is refused with its own message', badCode && (await kiosk.getByTestId('kiosk-in').count()) === 0);
  await kiosk.getByTestId('kiosk-code').fill(code.toLowerCase());
  await kiosk.getByTestId('kiosk-pair').click();
  await kiosk.getByTestId('kiosk-in').waitFor({ timeout: 15000 });
  check('the code pairs the kiosk (typed in lower case) and it shows its name and zone', (await kiosk.locator('.ks-title').innerText()).includes(kioskName) && (await kiosk.locator('.ks-title').innerText()).includes(`E2E office ${tag}`));
  await kiosk.reload();
  await kiosk.getByTestId('kiosk-in').waitFor({ timeout: 15000 });
  check('the kiosk stays paired after a reload (token kept on the device)', true);

  const presentNow = async () => {
    const r = await admin.api('GET', '/v1/attendance/today');
    return r.json?.totals?.present ?? -1;
  };
  const presentBefore = await presentNow();

  // 3. Unknown face.
  await faceMode('unknown');
  await kiosk.getByTestId('kiosk-in').click();
  const refusal = kiosk.locator('.ks-main [role=alert], .ks-main .dx-alert').first();
  await refusal.waitFor({ timeout: 30000 });
  const refusalText = await refusal.innerText();
  check('an unknown face is refused with the "did not match" text', /did not match/i.test(refusalText), refusalText.slice(0, 80));
  check('after a refusal the kiosk is ready for the next person, nobody is greeted', (await kiosk.getByTestId('kiosk-in').isVisible()) && (await kiosk.getByTestId('kiosk-result').count()) === 0);

  // 4. Known face.
  await faceMode('last');
  await kiosk.getByTestId('kiosk-in').click();
  const result = kiosk.getByTestId('kiosk-result');
  await result.waitFor({ timeout: 30000 });
  const greeting = await result.innerText();
  check('a known face checks in and the kiosk greets the employee by name', greeting.includes(`Welcome, ${empName}`), greeting.slice(0, 80));
  await kiosk.getByTestId('kiosk-in').waitFor({ timeout: 15000 });
  check('the greeting goes away by itself and the kiosk is ready again', true);

  await go(admin.page, '/hr/today');
  await admin.page.getByTestId('hr-nav-today').click();
  const totals = admin.page.getByTestId('hr-totals');
  await totals.waitFor({ timeout: 15000 });
  const presentAfter = await presentNow();
  const presentShown = await totals.getByTestId('day-present').locator('strong').innerText();
  check("the check-in counts in the admin's Today overview", presentAfter === presentBefore + 1 && Number(presentShown) === presentAfter, `before=${presentBefore} after=${presentAfter} shown=${presentShown}`);
  // The overview lists who is at work, not just how many: the employee's row names them and the kiosk they used.
  const atWork = admin.page.getByTestId('hr-people');
  const workRow = atWork.getByTestId('hr-person').filter({ hasText: empName });
  const rowShown = await workRow.first().waitFor({ timeout: 15000 }).then(() => true, () => false);
  const rowText = rowShown ? await workRow.first().innerText() : '';
  check("the employee's name shows in the Today overview's list of who came, with the kiosk as the source", rowShown && rowText.includes(`Kiosk: ${kioskName}`) && /\d\d:\d\d/.test(rowText), rowText.replace(/\s+/g, ' ').slice(0, 120));

  // 5. Not sure: the person picks their own name, the server verifies exactly that person.
  await faceMode('confirm');
  await kiosk.getByTestId('kiosk-in').click();
  await kiosk.getByTestId('kiosk-candidate').first().waitFor({ timeout: 30000 });
  check('when the service is not sure the kiosk asks who it is, and offers a "none of these" way out', (await kiosk.locator(`[data-testid=kiosk-candidate]:has-text("${empName}")`).count()) === 1 && (await kiosk.getByTestId('kiosk-none').count()) === 1);
  await kiosk.locator(`[data-testid=kiosk-candidate]:has-text("${empName}")`).click();
  await result.waitFor({ timeout: 30000 });
  const again = await result.innerText();
  check('picking the name finds that the person came already: said politely, counted once', again.includes(`${empName}, you have already checked in today`) && (await presentNow()) === presentAfter, again.slice(0, 80));
  await kiosk.getByTestId('kiosk-in').waitFor({ timeout: 15000 });

  // 6a. The API is unreachable while the kiosk starts: it says so, then retries by itself once the API is back.
  await kiosk.route('**/api/v1/kiosk/**', (r) => r.abort('internetdisconnected'));
  await kiosk.reload();
  await kiosk.getByText('No connection to the server', { exact: false }).waitFor({ timeout: 20000 });
  check('a kiosk that starts without the API says there is no connection (and keeps its pairing)', (await kiosk.getByTestId('kiosk-code').count()) === 0);
  await kiosk.unroute('**/api/v1/kiosk/**');
  const recovered = await kiosk.getByTestId('kiosk-in').waitFor({ timeout: 25000 }).then(() => true, () => false);
  check('once the API is back the kiosk recovers by itself, without anyone touching it', recovered);

  // 6b. The API drops while a check-in is on its way: the kiosk tells the person and the next try works.
  await faceMode('last');
  await kiosk.route('**/api/v1/kiosk/checkins', (r) => r.abort('internetdisconnected'));
  await kiosk.getByTestId('kiosk-in').click();
  await refusal.waitFor({ timeout: 30000 });
  const lostText = await refusal.innerText();
  check('a check-in lost on the network says there is no connection, and the kiosk is ready again', /No connection/i.test(lostText) && (await kiosk.getByTestId('kiosk-in').isVisible()) && (await kiosk.getByTestId('kiosk-result').count()) === 0, lostText.slice(0, 80));
  await kiosk.unroute('**/api/v1/kiosk/checkins');
  await kiosk.getByTestId('kiosk-in').click();
  await result.waitFor({ timeout: 30000 });
  check('with the API back, the same person is recognised', (await result.innerText()).includes(empName));
  await kiosk.getByTestId('kiosk-in').waitFor({ timeout: 15000 });

  // 7. Revoked.
  await go(admin.page, '/hr/settings');
  await admin.page.waitForSelector('[data-testid=admin-attendance]', { timeout: 15000 });
  await tab(admin.page, 'Kiosks');
  await admin.page.locator(`[data-testid=att-kiosk]:has-text("${kioskName}")`).getByTestId('att-kiosk-more').click();
  await admin.page.getByTestId('att-kiosk-revoke').click();
  await admin.page.locator('dialog[open] button[data-variant="danger"]').click();
  await admin.page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 10000 });
  await kiosk.getByTestId('kiosk-in').click();
  await kiosk.getByTestId('kiosk-code').waitFor({ timeout: 20000 });
  check('a revoked kiosk goes back to pairing and says it was revoked', /revoked/i.test(await kiosk.locator('.ks-main').innerText()));
  await admin.page.locator(`[data-testid=att-kiosk]:has-text("${kioskName}")`).getByTestId('att-kiosk-more').click();
  await admin.page.getByTestId('att-kiosk-delete').click();
  await kctx.close();
} catch (e) {
  console.log('FAILED  unexpected error :: ' + String(e).split('\n')[0]);
  console.log('  at ' + (String(e.stack).split('\n').find((l) => l.includes('kiosk.e2e.mjs')) ?? '?').trim());
  if (admin) console.log('  admin page: ' + admin.page.url());
  exit = 1;
} finally {
  await faceMode('unknown').catch(() => undefined);
  if (admin) {
    if (employeeId) await admin.api('DELETE', `/v1/admin/attendance/employees/${employeeId}`).catch(() => undefined);
    for (const k of (await admin.api('GET', '/v1/admin/attendance/kiosks').catch(() => ({ json: null }))).json?.items ?? []) {
      if (k.zoneId === zoneId || String(k.name).endsWith(tag)) await admin.api('DELETE', `/v1/admin/attendance/kiosks/${k.id}`).catch(() => undefined);
    }
    if (zoneId) await admin.api('DELETE', `/v1/admin/attendance/zones/${zoneId}`).catch(() => undefined);
    await admin.ctx.close();
  }
  await person.cleanup();
  await camera.cleanup();
  await browser.close();
}
if (results.some((r) => !r)) exit = 1;
console.log(exit === 0 ? 'E2E: ALL PASSED' : 'E2E: FAILURES');
process.exit(exit);
