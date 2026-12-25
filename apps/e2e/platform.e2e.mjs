// End-to-end: how an organisation starts, in a real browser against the real API and Keycloak (owner decision 2026-12-22:
// only the platform administrator opens organisations; their administrators add the employees).
//   1. An organisation's administrator is not the platform administrator: the console and its API refuse them.
//   2. The platform administrator opens an organisation with its first administrator.
//   3. That administrator signs in with the given password, has to choose a new one, and lands in their own organisation:
//      nobody of another organisation is listed. They add an employee, who signs in with the login they were given.
//   4. The platform administrator opens that organisation's HR, sees its employee and all organisations' attendance; the
//      organisation's administrator cannot open another organisation, whatever they send.
//   5. The platform administrator suspends the organisation: its people are told so instead of seeing a home where nothing
//      works. Resumed, "Try again" brings them back in.
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickOption } from './pick.mjs';
import { writePng } from './face-photo.mjs';
import { BASE, launchBrowser, newEnglishContext } from './kc.mjs';

const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');

const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};

const tag = randomBytes(3).toString('hex');
const secret = () => `Pw-${randomBytes(9).toString('base64url')}-7k`;
const org = `Savdo Markazi ${tag}`;
const boss = { name: 'Dilnoza', email: `boss.${tag}@${tag}.sammeet-e2e.test`, given: secret(), own: secret() }; // one name only: no last name
const emp = { first: 'Bekzod', last: `Xodim${tag}`, login: `emp.${tag}`, password: secret() };

const dir = await mkdtemp(join(tmpdir(), 'davra-e2e-platform-'));
const browser = await launchBrowser();

/** Opens the app and submits the identity provider's sign-in form; what comes next is the caller's business. */
async function submitSignIn(username, password) {
  const ctx = await newEnglishContext(browser, { viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/app');
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  return page;
}
async function signIn(username, password) {
  const page = await submitSignIn(username, password);
  await page.waitForSelector('.home', { timeout: 30000 });
  return page;
}
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ');

let exit = 0;
try {
  // ---------- 1. not for organisation administrators ----------
  const demoAdmin = await signIn('admin.demo', PASSWORD);
  const [me] = await Promise.all([demoAdmin.waitForRequest((r) => r.url().includes('/api/v1/platform/me'), { timeout: 20000 }), demoAdmin.goto(BASE + '/platform')]);
  await demoAdmin.waitForSelector('[data-testid=platform-denied]', { timeout: 20000 });
  check("an organisation's administrator is refused the platform console", (await demoAdmin.getByTestId('platform-console').count()) === 0);
  const headers = { Authorization: me.headers()['authorization'], Origin: BASE };
  const asAdmin = await demoAdmin.request.get(`${BASE}/api/v1/platform/orgs`, { headers });
  const create = await demoAdmin.request.post(`${BASE}/api/v1/platform/orgs`, { headers, data: { name: 'Nope', adminName: 'Nope', adminEmail: `no.${tag}@example.test`, adminPassword: secret() } });
  check('the platform API refuses them too', asAdmin.status() === 403 && create.status() === 403, `list=${asAdmin.status()} create=${create.status()}`);
  await demoAdmin.context().close();

  // ---------- 2. the platform administrator opens an organisation ----------
  const owner = await signIn('owner.demo', PASSWORD);
  await owner.goto(BASE + '/platform');
  await owner.waitForSelector('[data-testid=platform-console]', { timeout: 20000 });
  await owner.getByTestId('sa-new').click();
  await owner.fill('[data-testid=sa-name]', org);
  await owner.fill('[data-testid=sa-admin-name]', boss.name);
  await owner.fill('[data-testid=sa-admin-email]', boss.email);
  await owner.fill('[data-testid=sa-admin-password]', boss.given);
  await owner.getByTestId('sa-create').click();
  const row = owner.locator(`[data-testid=sa-org-row]:has-text("${org}")`);
  const opened = await row.waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  check('the platform administrator opens an organisation and sees it as active', opened && /Active/.test(await text(row)), opened ? await text(row) : await owner.locator('dialog[open] [role=alert]').allInnerTexts().then((x) => x.join(' | ')));

  await row.locator('.sa__open button').last().click();
  await owner.locator('dialog[open]').getByRole('radio', { name: 'Maximum' }).click();
  await owner.locator('dialog[open]').getByRole('button', { name: 'Close' }).click();
  const max = await row.getByTestId('sa-org-max').waitFor({ timeout: 15000 }).then(() => true, () => false);
  check('the platform administrator gives it the Maximum plan (meetings without a time limit)', max);
  await owner.getByTestId('platform-accounts').click();
  const accounts = await owner.getByTestId('sa-accounts').or(owner.getByText('No personal accounts found.')).first().waitFor({ timeout: 15000 }).then(() => true, () => false);
  check('and sees the personal accounts apart from the organisations', accounts);
  await owner.getByTestId('platform-link').click();

  // ---------- 3. the organisation's own administrator ----------
  const admin = await submitSignIn(boss.email, boss.given);
  await admin.waitForSelector('#password-new', { timeout: 30000 });
  check('the first sign-in asks for a new password', true);
  await admin.fill('#password-new', boss.own);
  await admin.fill('#password-confirm', boss.own);
  await admin.locator('#password-confirm').press('Enter');
  await admin.waitForSelector('.home', { timeout: 45000 });
  check('with the new password the administrator lands on the meetings home', true);
  await admin.goto(BASE + '/platform');
  await admin.waitForSelector('[data-testid=platform-denied]', { timeout: 20000 });
  check('the new administrator does not get the platform console', true);

  await admin.goto(BASE + '/hr/people');
  const people = admin.locator('section[aria-labelledby="sec-users"] table.data tbody tr');
  await people.first().waitFor({ timeout: 20000 });
  const names = await people.allInnerTexts();
  check('the people list holds the administrator alone, nobody of another organisation', names.length === 1 && names[0].includes(boss.name), names.join(' | ').replace(/\s+/g, ' '));

  const photo = join(dir, 'photo.png');
  await writePng(photo);
  await admin.getByTestId('add-user').click();
  await admin.getByTestId('employee-open').click();
  await admin.waitForSelector('[data-testid=emp-form]', { timeout: 10000 });
  await admin.fill('[data-testid=emp-first]', emp.first);
  await admin.fill('[data-testid=emp-last]', emp.last);
  await admin.fill('[data-testid=emp-login]', emp.login);
  await admin.fill('[data-testid=emp-password]', emp.password);
  await admin.setInputFiles('[data-testid=emp-file]', photo);
  await admin.waitForSelector('[data-testid=emp-thumb]', { timeout: 5000 });
  await admin.check('[data-testid=emp-consent]');
  await admin.getByTestId('emp-save').click();
  const added = await admin.locator(`section[aria-labelledby="sec-users"] table.data tbody tr:has-text("${emp.last}")`).waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  check('the administrator of a brand-new organisation adds an employee', added, added ? '' : (await admin.locator('[data-testid=emp-form] [role=alert]').allInnerTexts()).join(' | '));

  const worker = await signIn(emp.login, emp.password);
  check('the employee signs in with the login and password they were given', true);
  await worker.goto(BASE + '/admin');
  const refused = await worker.getByTestId('admin-no-access').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  check('the employee has no administration', refused && (await worker.locator('.sh-panel [data-testid^=admin-]').count()) === 0);

  // ---------- 4. the platform administrator sees every organisation, an organisation's administrator only their own ----------
  await row.getByTestId('sa-org-name').click();
  await owner.waitForURL(/\/hr/, { timeout: 20000 });
  const bar = owner.getByTestId('org-bar');
  await bar.waitFor({ timeout: 20000 });
  check('the platform administrator opens the HR of that organisation, named on the page', (await owner.getByTestId('org-name').first().innerText()) === org);
  await owner.goto(BASE + '/hr/people');
  const seen = await owner.locator(`section[aria-labelledby="sec-users"] table.data tbody tr:has-text("${emp.last}")`).waitFor({ timeout: 20000 }).then(() => true, () => false);
  check('and sees its employee', seen);
  await owner.getByTestId('hr-nav-orders').click();
  await owner.getByTestId('order-add').click();
  await pickOption(owner, '[data-testid=order-kind]', 'other');
  await owner.fill('[data-testid=order-text]', 'Office hours in January');
  await owner.getByTestId('order-save').click();
  const ordered = await owner.locator('[data-testid=order-row]:has-text("№ 1")').waitFor({ timeout: 20000 }).then(() => true, () => false);
  check('the admin panel has the orders of that organisation, and a new one is number 1', ordered, ordered ? '' : (await owner.locator('dialog[open] [role=alert]').allInnerTexts()).join(' | '));
  check('the admin panel has no meetings in its side panel', (await owner.getByTestId('nav-meetings').count()) === 0);
  await owner.getByTestId('org-bar-back').click();
  await owner.waitForURL(/\/platform/, { timeout: 20000 });
  await owner.getByTestId('sa-totals').waitFor({ timeout: 20000 });
  // Four counts, then the share: a dash when nobody is due today (a day off).
  check("the organisations table has the organisation's attendance today", /( \d+){4} (\d+%|–)( |$)/.test(await text(row)), await text(row));
  const [mine] = await Promise.all([admin.waitForRequest((r) => r.url().includes('/api/v1/admin/users'), { timeout: 20000 }), admin.goto(BASE + '/hr/people')]);
  const cross = await admin.request.get(`${BASE}/api/v1/admin/users`, { headers: { Authorization: mine.headers()['authorization'], 'X-Manage-Org': 'demo' } });
  const crossOrg = await admin.request.get(`${BASE}/api/v1/admin/users`, { headers: { Authorization: mine.headers()['authorization'], 'X-Org': 'demo' } });
  const today = await admin.request.get(`${BASE}/api/v1/platform/attendance/today`, { headers: { Authorization: mine.headers()['authorization'] } });
  check("an organisation's administrator cannot open another organisation", cross.status() === 403 && crossOrg.status() === 403 && today.status() === 403, `manage=${cross.status()} org=${crossOrg.status()} today=${today.status()}`);
  check('and is not offered a choice of organisations', (await admin.getByTestId('org-bar').count()) === 0);
  await owner.goto(BASE + '/platform');
  await row.waitFor({ timeout: 20000 });

  // ---------- 5. suspended and resumed ----------
  await row.getByRole('button', { name: /^Details/ }).click();
  await owner.getByTestId('sa-suspend').click();
  await owner.getByTestId('sa-suspend-confirm').click();
  await owner.getByTestId('sa-resume').waitFor({ timeout: 15000 });
  for (const [who, page] of [['administrator', admin], ['employee', worker]]) {
    await page.goto(BASE + '/app');
    const card = page.getByTestId('account-blocked');
    const told = await card.waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    check(`the ${who} of a suspended organisation is told so`, told && /suspended/i.test(await text(card)), told ? await text(card) : page.url());
  }
  await owner.getByTestId('sa-resume').click();
  await owner.getByTestId('sa-suspend').waitFor({ timeout: 15000 });
  for (const [who, page] of [['administrator', admin], ['employee', worker]]) {
    await page.getByTestId('ac-retry').click();
    const back = await page.waitForSelector('.home', { timeout: 20000 }).then(() => true).catch(() => false);
    check(`resumed, "Try again" lets the ${who} back in`, back);
  }
} catch (err) {
  console.log('FAILED  unexpected error :: ' + String(err).split('\n').slice(0, 3).join(' '));
  exit = 1;
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
if (results.some((r) => !r)) exit = 1;
console.log(exit === 0 ? 'PLATFORM E2E: ALL PASSED' : 'PLATFORM E2E: FAILURES');
process.exit(exit);
