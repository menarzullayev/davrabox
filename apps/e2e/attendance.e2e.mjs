// End-to-end: the attendance flow role by role, in a real browser against the real API, Keycloak, MinIO and a face-service
// stand-in (face-stub.mjs; the face models themselves are tested in apps/face).
//   1. The organization admin creates an office zone in the map dialog and adds an employee with the one-form flow (login,
//      password, a photo file, consent, the start date that defaults to today); the employee is then in the people list.
//   2. The employee signs in with that login on a phone-sized screen and gets the check-in-first screen. Outside the zone the
//      check-in is refused with the distance; inside it, with the fake camera, the arrival is recorded. After that
//      nothing more is asked that day (only arrivals are recorded).
//   3. The admin, as HR, opens the timesheet grid: the employee's day is "P" (present), the days before the start date are blank,
//      and the Excel export downloads.
//   4. The employee asks for a day off next week; the admin approves it; the employee sees the answer and the timesheet shows the
//      absence instead of an empty (later: absent) day.
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { devices } from 'playwright-core';
import { faceCameraClip } from './face-camera.mjs';
import { writePng } from './face-photo.mjs';
import { BASE, launchBrowser, newEnglishContext } from './kc.mjs';
import { pickOption } from './pick.mjs';

const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');
const FACE_STATS = `http://127.0.0.1:${process.env.FACE_STUB_PORT ?? 58090}/stats`;
const TZ = 'Asia/Tashkent'; // the attendance time zone of the server (schedule.ts)

/** Great-circle distance in metres (the API's haversineM). */
function haversineM(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Now in the attendance zone: ISO weekday (1 = Monday), minutes since midnight, day of month, "YYYY-MM". */
const tashkentDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function tashkentNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) + 1, minutes: Number(p.hour) * 60 + Number(p.minute), day: Number(p.day), month: `${p.year}-${p.month}` };
}
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const faceStats = async () => (await fetch(FACE_STATS)).json();

async function signIn(ctx, username, password) {
  const page = await ctx.newPage();
  await page.goto(BASE + '/app');
  const signInButton = page.getByRole('button', { name: /^(Sign in|Kirish|Войти)$/ });
  await page.locator('#username').or(signInButton).first().waitFor({ timeout: 30000 });
  if (await signInButton.isVisible()) await signInButton.click();
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 30000 });
  return page;
}
const gotoPath = (page, path) => page.evaluate((h) => { history.pushState({}, '', h); window.dispatchEvent(new PopStateEvent('popstate')); }, path);

// The office: a point in Tashkent, 150 m radius. "Outside" is about 1 km north of it.
const OFFICE = { lat: 41.311081, lng: 69.240562 };
const RADIUS = 150;
const OUTSIDE = { lat: 41.32, lng: 69.240562 };
const outsideM = Math.round(haversineM(OUTSIDE, OFFICE));

const dir = await mkdtemp(join(tmpdir(), 'davra-e2e-face-')); // a private directory (0700), removed at the end
const photo = join(dir, 'photo.png');
const camera = await faceCameraClip(); // a real face turning, for the capture guidance
await writePng(photo);
const browser = await launchBrowser([`--use-file-for-fake-video-capture=${camera.path}`]);

const tag = randomBytes(3).toString('hex');
const zoneName = `E2E office ${tag}`;
const emp = { first: 'Aziz', last: `Tester${tag}`, login: `att.${tag}`, password: `Pw-${randomBytes(9).toString('base64url')}-7k` };
const empName = `${emp.first} ${emp.last}`;
let exit = 0;
try {
  // ---------- 1. organization admin ----------
  const actx = await newEnglishContext(browser, { timezoneId: TZ, viewport: { width: 1366, height: 900 } });
  let token = null; // the admin's bearer token, read from the app's own API calls (used for the test schedule only)
  actx.on('request', (r) => {
    const h = r.headers()['authorization'];
    if (h?.startsWith('Bearer ') && r.url().includes('/api/v1/')) token = h;
  });
  const a = await signIn(actx, 'admin.demo', PASSWORD);

  await a.goto(BASE + '/hr/settings');
  await a.getByRole('tab', { name: 'Zones' }).click();
  await a.getByTestId('att-zone-add').click();
  await a.waitForSelector('dialog.dx-dialog[open] [data-testid=att-zone-name]', { timeout: 10000 });
  const mapShown = await a.waitForSelector('dialog.dx-dialog[open] [data-testid=zone-map-edit]', { timeout: 20000 }).then(() => true).catch(() => false);
  check('the zone dialog shows the map picker', mapShown);
  await a.fill('[data-testid=att-zone-name]', zoneName);
  await a.fill('[data-testid=att-zone-lat]', String(OFFICE.lat));
  await a.fill('[data-testid=att-zone-lng]', String(OFFICE.lng));
  await a.fill('[data-testid=att-zone-radius]', String(RADIUS));
  await a.locator('[data-testid=att-zone-radius]').blur();
  check('the radius slider follows the typed radius', (await a.getByTestId('att-zone-radius-slider').getAttribute('aria-valuetext')) === `${RADIUS} m`);
  await a.getByTestId('att-zone-save').click();
  await a.waitForFunction(() => !document.querySelector('dialog.dx-dialog[open]'), null, { timeout: 15000 });
  const zoneRow = a.locator(`[data-testid=att-zone]:has-text("${zoneName}")`);
  await zoneRow.waitFor({ timeout: 15000 });
  const zoneText = await zoneRow.innerText();
  check('the new zone is listed with its coordinates and radius', zoneText.includes(String(OFFICE.lat)) && zoneText.includes(String(OFFICE.lng)) && zoneText.includes(String(RADIUS)), zoneText.replace(/\s+/g, ' '));

  await gotoPath(a, '/hr/people');
  await a.waitForSelector('section[aria-labelledby="sec-users"]', { timeout: 15000 });
  await a.getByTestId('add-user').click();
  await a.getByTestId('employee-open').click();
  await a.waitForSelector('[data-testid=emp-form]', { timeout: 10000 });
  await a.fill('[data-testid=emp-first]', emp.first);
  await a.fill('[data-testid=emp-last]', emp.last);
  await a.fill('[data-testid=emp-login]', emp.login);
  await a.fill('[data-testid=emp-password]', emp.password);
  const hireDefault = await a.getByTestId('emp-hired-on').getAttribute('data-value');
  let todayIso = tashkentDate();
  check('the start date of a new employee defaults to today', hireDefault === todayIso, `${hireDefault} vs ${todayIso}`);
  await a.setInputFiles('[data-testid=emp-file]', photo);
  await a.waitForSelector('[data-testid=emp-thumb]', { timeout: 5000 });
  check('the photo file shows as a thumbnail in the form', (await a.locator('[data-testid=emp-thumb]').count()) === 1);
  await a.check('[data-testid=emp-consent]');
  await a.getByTestId('emp-save').click();
  await a.waitForFunction(() => !document.querySelector('[data-testid=emp-form]'), null, { timeout: 30000 }).catch(() => undefined);
  const formError = await a.locator('[data-testid=emp-form] [role=alert]').allInnerTexts().catch(() => []);
  check('the one-form employee creation saves (account, membership, attendance employee, enrolled photo)', formError.length === 0 && (await a.locator('[data-testid=emp-form]').count()) === 0, formError.join(' | '));
  const listed = await a.waitForSelector(`section[aria-labelledby="sec-users"] table.data tbody tr:has-text("${emp.last}")`, { timeout: 15000 }).then(() => true).catch(() => false);
  check('the admin sees the new employee in the people list', listed);
  const afterEnroll = await faceStats();
  check('the photo went through the face service once', afterEnroll.enroll >= 1, JSON.stringify(afterEnroll));

  // Test setup through the API (not the flow under test): a weekly schedule whose day today runs from 10 minutes ago to 10
  // minutes from now, so the arrival is on time and the day counts as "present".
  let t = tashkentNow();
  if (t.minutes > 1425 || t.minutes < 2) {
    await new Promise((r) => setTimeout(r, ((1440 - t.minutes + 3) % 1440) * 60_000)); // never straddle midnight in Tashkent
    t = tashkentNow();
    todayIso = tashkentDate(); // the schedule below is for the new day's weekday
  }
  const day = { start: hhmm(Math.max(0, t.minutes - 10)), end: hhmm(Math.min(1439, t.minutes + 10)) };
  if (!token) throw new Error('no bearer token seen in the admin app');
  const api = (method, path, data) => actx.request.fetch(`${BASE}/api/v1/admin/attendance${path}`, { method, headers: { Authorization: token, Origin: BASE }, data });
  const sched = await api('POST', '/schedules', { name: `E2E day ${tag}`, weekly: { [String(t.weekday)]: day }, graceMinutes: 30 });
  if (!sched.ok()) throw new Error(`schedule: ${sched.status()} ${await sched.text()}`);
  const scheduleId = (await sched.json()).id;
  const emps = (await (await api('GET', '/employees')).json()).items;
  const me = emps.find((e) => e.displayName === empName);
  check('the new person is an attendance employee with one reference photo', Boolean(me) && me.photoCount === 1, me ? `photos=${me.photoCount}` : 'not found');
  const put = await api('PUT', `/employees/${me.id}`, { scheduleId });
  if (!put.ok()) throw new Error(`assign schedule: ${put.status()}`);

  // ---------- 2. the employee, on a phone ----------
  const ectx = await newEnglishContext(browser, { ...devices['Pixel 7'], timezoneId: TZ, geolocation: { latitude: OUTSIDE.lat, longitude: OUTSIDE.lng, accuracy: 15 }, permissions: ['geolocation', 'camera'] });
  // Check-in works only in the Android app: this stands in for the app's shell and its LocationCheck plugin.
  await ectx.addInitScript(() => {
    const granted = async () => ({ camera: 'granted', location: 'granted' });
    const getLocation = () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, mock: false }), () => no(new Error('unavailable'))));
    window.Capacitor = { isNativePlatform: () => true, Plugins: { LocationCheck: { getLocation, checkPermissions: granted, requestPermissions: granted } } };
  });
  const e = await signIn(ectx, emp.login, emp.password);
  check('the employee signs in with the login and password the admin chose', true);
  const gate = e.getByTestId('checkin-gate');
  await gate.waitFor({ timeout: 20000 });
  check('the check-in-first screen comes before the meetings home', (await gate.getAttribute('class')).includes('chk-gate--screen'));

  const startCheckin = async () => {
    await e.getByTestId('chk-gate-go').click();
    const allow = e.getByTestId('chk-gate-allow');
    if (await allow.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await allow.click();
  };
  // The same person in a browser on a computer: told to use the app, with nothing to press.
  const lctx = await newEnglishContext(browser, { timezoneId: TZ, viewport: { width: 1366, height: 900 }, geolocation: { latitude: OFFICE.lat, longitude: OFFICE.lng, accuracy: 15 }, permissions: ['geolocation', 'camera'] });
  const l = await signIn(lctx, emp.login, emp.password);
  await l.goto(BASE + '/hr/checkin');
  const panel = l.locator('section[aria-labelledby="chk-title"]'); // the panel only: the side menu has a "Check in" section button
  const told = await panel.locator('[data-testid=chk-app-only][data-device=computer]').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  const toPress = await panel.getByRole('button').allInnerTexts();
  check('on a computer there is no check-in, only the way to the Android app', told && toPress.length === 0, `told=${told} buttons=${toPress.join('|')}`);
  await lctx.close();

  const beforeOutside = await faceStats();
  await startCheckin();
  const refusal = e.locator('[data-testid=checkin-gate] .chk-problem');
  await refusal.waitFor({ timeout: 30000 });
  const refusalText = await refusal.innerText();
  const shownM = Number(/about (\d+) m/.exec(refusalText)?.[1]);
  check('outside the zone the check-in is refused with a clear message', /outside the work zone/i.test(refusalText), refusalText);
  check('the refusal tells the distance to the zone', Math.abs(shownM - outsideM) <= 2, `shown=${shownM} expected≈${outsideM}`);
  check('a location refusal does not ask the face service', (await faceStats()).verify === beforeOutside.verify);

  await ectx.setGeolocation({ latitude: OFFICE.lat + 0.0002, longitude: OFFICE.lng, accuracy: 15 }); // ~22 m from the centre
  await startCheckin();
  const doneIn = e.locator('[data-testid=checkin-gate] .chk-gate__title', { hasText: 'Welcome!' });
  const inOk = await doneIn.waitFor({ timeout: 40000 }).then(() => true).catch(() => false);
  const inProblem = inOk ? '' : await refusal.innerText().catch(() => '');
  check('inside the zone, with the fake camera, the arrival is recorded', inOk, inProblem);
  check('the arrival is on time', inOk && /on time/i.test(await gate.innerText()));
  const afterIn = await faceStats();
  check('the check-in was decided by the face service against the enrolled reference', afterIn.accepted === beforeOutside.accepted + 1 && afterIn.rejected === beforeOutside.rejected, JSON.stringify(afterIn));
  await e.getByTestId('chk-gate-continue').click();
  await gate.waitFor({ state: 'detached', timeout: 5000 });
  check('Continue leaves the check-in screen for the home', await e.locator('.home').isVisible());

  // Only the arrival is recorded: near the end of the working day home asks for nothing more, and the HR tab says when they came.
  await e.goto(BASE + '/hr/checkin');
  const came = await e.getByText(/You have already checked in today, at \d\d:\d\d/).waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  check('after the arrival there is nothing more to press, only the time it was recorded', came && (await e.getByTestId('chk-go').count()) === 0);
  await e.goto(BASE + '/app');
  await e.waitForSelector('.home', { timeout: 30000 });
  await e.waitForTimeout(1500);
  check('the check-in screen does not come back the same day', (await gate.count()) === 0);

  // ---------- 3. HR (the organization admin) ----------
  await a.goto(BASE + '/hr/records');
  const recs = a.locator(`[data-testid=hr-rec]:has-text("${emp.last}")`);
  await recs.first().waitFor({ timeout: 20000 });
  check('the check-in log lists one arrival', (await recs.count()) === 1, `${await recs.count()}`);
  await recs.first().getByTestId('hr-rec-photo').click();
  const pic = a.getByTestId('hr-photo-img');
  await pic.waitFor({ timeout: 15000 });
  const decoded = await a.waitForFunction(() => document.querySelector('[data-testid=hr-photo-img]')?.naturalWidth > 0, null, { timeout: 10000 }).then(() => true).catch(() => false);
  check('the photo taken at the check-in opens', decoded);
  await a.goto(BASE + '/hr/today');
  await a.getByTestId('hr-nav-timesheet').click();
  await a.waitForSelector('[data-testid=ts-grid]', { timeout: 20000 });
  const row = a.locator(`[data-testid=ts-row]:has-text("${emp.last}")`);
  await row.waitFor({ timeout: 15000 });
  const cell = row.locator('td').nth(t.day - 1);
  const code = (await cell.innerText()).trim();
  check("the timesheet grid shows the employee's day as present", code === 'present' && ((await cell.getAttribute('class')) ?? '').includes('ts-P'), `day ${t.day} = ${code}`);

  const earlier = (await row.locator('td').allInnerTexts()).slice(0, t.day - 1).map((x) => x.trim());
  check('days before the start date are blank, never absent', earlier.every((x) => x === ''), earlier.join('|'));
  const ahead = t.day + 7;
  if (ahead <= (await row.locator('td').count()) - 5) {
    const next = (await row.locator('td').nth(ahead - 1).innerText()).trim();
    check('the same working day next week is not counted as absent yet', next === '', `day ${ahead} = "${next}"`);
  }
  const [download] = await Promise.all([a.waitForEvent('download', { timeout: 20000 }), a.getByTestId('ts-download').click()]);
  const file = await readFile(await download.path());
  check('the Excel timesheet downloads', /\.xlsx$/i.test(download.suggestedFilename()) && file.length > 1000 && file.subarray(0, 2).toString() === 'PK', download.suggestedFilename());
  // The same sheet as text (the API still has it for other systems), to read the employee's row.
  const month = /\d{4}-\d{2}/.exec(download.suggestedFilename())?.[0] ?? '';
  const csv = await (await api('GET', `/timesheet?month=${month}&format=csv&lang=en`)).text();
  const line = csv.split(/\r?\n/).find((l) => l.includes(emp.last)) ?? '';
  check("the timesheet file has the employee's row with the present day", line.split(/[;,]/).map((x) => x.replace(/"/g, '').trim()).includes('P'), line.slice(0, 160));

  // ---------- 4. a request for a day off: employee asks, admin approves, the timesheet follows ----------
  const type = await api('POST', '/absence-types', { name: `Vacation ${tag}`, paid: true });
  if (!type.ok()) throw new Error(`absence type: ${type.status()} ${await type.text()}`);
  const typeId = (await type.json()).id;
  // The same weekday next week, or the first later one that is no public holiday (1 January, found on 25 December): a working
  // day of the test schedule. It may fall in the next month.
  const off = new Date(`${todayIso}T12:00:00Z`);
  const isHoliday = async (iso) => {
    const r = await actx.request.fetch(`${BASE}/api/v1/attendance/shifts/holidays?year=${iso.slice(0, 4)}`, { headers: { Authorization: token, Origin: BASE } });
    if (!r.ok()) throw new Error(`holidays: ${r.status()} ${await r.text()}`);
    return (await r.json()).items.some((h) => h.day === iso);
  };
  do off.setUTCDate(off.getUTCDate() + 7);
  while (await isHoliday(off.toISOString().slice(0, 10)));
  const offDay = off.getUTCDate();
  const nextMonth = off.toISOString().slice(0, 7) !== todayIso.slice(0, 7);
  const pickDay = async (testId) => {
    await e.getByTestId(testId).click();
    if (nextMonth) await e.getByTestId('dt-next').click();
    await e.locator(`.dx-dtp__day[data-day="${offDay}"]`).click();
    const done = e.getByTestId('dt-done');
    if (await done.isVisible().catch(() => false)) await done.click();
  };
  await e.goto(BASE + '/hr');
  // On a phone the side panel is one section picker.
  await pickOption(e, '[data-testid=hr-section-picker] [role=combobox]', 'requests');
  await e.waitForSelector('[data-testid=hr-request-form]', { timeout: 15000 });
  await pickOption(e, '[data-testid=hr-req-type]', 'absence');
  await pickOption(e, '[data-testid=hr-absence-type]', typeId);
  await pickDay('hr-from');
  await pickDay('hr-to');
  await e.fill('[data-testid=hr-reason]', `Family day ${tag}`);
  await e.getByTestId('hr-send').click();
  const mine = e.locator(`[data-testid=hr-request]:has-text("Family day ${tag}")`);
  await mine.waitFor({ timeout: 15000 });
  check('the employee sends a day-off request and sees it as pending', /pending/i.test(await mine.innerText()), (await mine.innerText()).replace(/\s+/g, ' '));
  check('the employee cannot approve their own request', (await e.getByTestId('hr-approve').count()) === 0 && (await e.getByTestId('hr-nav-team').count()) === 0);

  await a.getByTestId('hr-nav-team').click();
  const waiting = a.locator(`[data-testid=hr-request]:has-text("Family day ${tag}")`);
  await waiting.waitFor({ timeout: 15000 });
  check('the admin sees who asks and why', (await waiting.innerText()).includes(empName));
  await waiting.getByTestId('hr-approve').click();
  await waiting.waitFor({ state: 'detached', timeout: 15000 });
  check('the approved request leaves the waiting list', await a.getByText('Decision saved.').isVisible());

  await e.reload(); // the section is in the address, so the same list comes back
  await mine.waitFor({ timeout: 15000 });
  check('the employee sees the request as approved', /approved/i.test(await mine.innerText()), (await mine.innerText()).replace(/\s+/g, ' '));
  await a.getByTestId('hr-nav-timesheet').click();
  await a.waitForSelector('[data-testid=ts-grid]', { timeout: 20000 });
  if (nextMonth) {
    await a.getByTestId('ts-month').click();
    if (off.getUTCMonth() === 0) await a.getByTestId('dt-next').click();
    await a.locator('.dx-dtp__months button').nth(off.getUTCMonth()).click();
  }
  const offCell = a.locator(`[data-testid=ts-row]:has-text("${emp.last}")`).locator('td').nth(offDay - 1);
  const shown = await a
    .waitForFunction(([last, i]) => [...document.querySelectorAll('[data-testid=ts-row]')].find((x) => x.textContent.includes(last))?.querySelectorAll('td')[i]?.textContent.trim() === 'E', [emp.last, offDay - 1], { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  check('the timesheet shows the approved day off', shown, `day ${offDay} = "${await offCell.innerText().catch(() => '')}"`);
  check('the kind of the absence is on the cell', ((await offCell.getAttribute('title')) ?? '').startsWith('Vacation'), (await offCell.getAttribute('title')) ?? '');
  await ectx.close();
  await actx.close();
} catch (err) {
  console.log('FAILED  unexpected error :: ' + String(err).split('\n')[0]);
  exit = 1;
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
  await camera.cleanup();
}
if (results.some((r) => !r)) exit = 1;
console.log(exit === 0 ? 'ATTENDANCE E2E: ALL PASSED' : 'ATTENDANCE E2E: FAILURES');
process.exit(exit);
