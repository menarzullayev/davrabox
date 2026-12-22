// End-to-end: the attendance flow role by role, in a real browser against the real API, Keycloak, MinIO and a face-service
// stand-in (face-stub.mjs; the face models themselves are tested in apps/face).
//   1. The organization admin creates an office zone in the map dialog and adds an employee with the one-form flow (login,
//      password, a photo file, consent, the start date that defaults to today); the employee is then in the people list.
//   2. The employee signs in with that login on a phone-sized screen and gets the check-in-first screen. Outside the zone the
//      check-in is refused with the distance; inside it, with the fake camera, the arrival is recorded. Near the end of the
//      (test) working day the same screen asks for the check-out.
//   3. The admin, as HR, opens the timesheet grid: the employee's day is "P" (present), the days before the start date are blank,
//      and the CSV export downloads.
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { devices } from 'playwright-core';
import { BASE, launchBrowser, newEnglishContext } from './kc.mjs';

const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');
const FACE_STATS = `http://127.0.0.1:${process.env.FACE_STUB_PORT ?? 58090}/stats`;
const TZ = 'Asia/Tashkent'; // the attendance time zone of the server (schedule.ts)

// ---- media fixtures, made here so no binary lives in the repository ----
const W = 640;
const H = 480;
/** A light oval "face" on a mid-grey background: bright enough for the capture's luma check (50..215). */
const lumaAt = (x, y) => (((x - W / 2) / 150) ** 2 + ((y - H / 2) / 190) ** 2 <= 1 ? 175 : 110);

/** A two-frame Y4M clip for Chromium's --use-file-for-fake-video-capture (it loops). */
async function writeY4m(path) {
  const y = Buffer.alloc(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) y[r * W + c] = lumaAt(c, r);
  const chroma = Buffer.alloc((W / 2) * (H / 2), 128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, chroma, chroma]);
  await writeFile(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F15:1 Ip A1:1 C420jpeg\n`), frame, frame]), { flag: 'wx', mode: 0o600 });
}

/** The same picture as a PNG (greyscale, 8 bit): the enrolment photo. */
async function writePng(path) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((W + 1) * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) raw[r * (W + 1) + 1 + c] = lumaAt(c, r);
  await writeFile(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]), { flag: 'wx', mode: 0o600 });
}

/** Great-circle distance in metres (the API's haversineM). */
function haversineM(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Now in the attendance zone: ISO weekday (1 = Monday), minutes since midnight, day of month, "YYYY-MM". */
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
const y4m = join(dir, 'camera.y4m');
const photo = join(dir, 'photo.png');
await writeY4m(y4m);
await writePng(photo);
const browser = await launchBrowser([`--use-file-for-fake-video-capture=${y4m}`]);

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

  await a.goto(BASE + '/app/admin/attendance');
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

  await gotoPath(a, '/app/admin/users');
  await a.waitForSelector('section[aria-labelledby="sec-users"]', { timeout: 15000 });
  await a.getByTestId('add-user').click();
  await a.getByTestId('employee-open').click();
  await a.waitForSelector('[data-testid=emp-form]', { timeout: 10000 });
  await a.fill('[data-testid=emp-first]', emp.first);
  await a.fill('[data-testid=emp-last]', emp.last);
  await a.fill('[data-testid=emp-login]', emp.login);
  await a.fill('[data-testid=emp-password]', emp.password);
  const hireDefault = await a.getByTestId('emp-hired-on').getAttribute('data-value');
  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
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
  // minutes from now, so the arrival is on time, the check-out prompt is due at once, and the day ends as "present".
  let t = tashkentNow();
  if (t.minutes > 1425 || t.minutes < 2) {
    await new Promise((r) => setTimeout(r, ((1440 - t.minutes + 3) % 1440) * 60_000)); // never straddle midnight in Tashkent
    t = tashkentNow();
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
  const e = await signIn(ectx, emp.login, emp.password);
  check('the employee signs in with the login and password the admin chose', true);
  const gate = e.getByTestId('checkin-gate');
  await gate.waitFor({ timeout: 20000 });
  check('the check-in-first screen comes before the meetings home', (await gate.getAttribute('data-kind')) === 'in' && (await gate.getAttribute('class')).includes('chk-gate--screen'));

  const startCheckin = async () => {
    await e.getByTestId('chk-gate-go').click();
    const allow = e.getByTestId('chk-gate-allow');
    if (await allow.waitFor({ timeout: 3000 }).then(() => true).catch(() => false)) await allow.click();
  };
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

  // The working day ends in about 10 minutes: home asks for the check-out now.
  await e.reload();
  await e.waitForSelector('.home', { timeout: 30000 });
  await gate.waitFor({ timeout: 20000 });
  check('near the end of the working day the screen asks for the check-out', (await gate.getAttribute('data-kind')) === 'out');
  await startCheckin();
  const outOk = await e.locator('[data-testid=checkin-gate] [data-testid=chk-gate-continue]').waitFor({ timeout: 40000 }).then(() => true).catch(() => false);
  check('the check-out is recorded', outOk, outOk ? '' : await refusal.innerText().catch(() => ''));
  await ectx.close();

  // ---------- 3. HR (the organization admin) ----------
  await a.goto(BASE + '/app/attendance');
  await a.getByRole('tab', { name: 'Timesheet' }).click();
  await a.waitForSelector('[data-testid=ts-grid]', { timeout: 20000 });
  const row = a.locator(`[data-testid=ts-row]:has-text("${emp.last}")`);
  await row.waitFor({ timeout: 15000 });
  const cell = row.locator('td').nth(t.day - 1);
  const code = (await cell.innerText()).trim();
  check("the timesheet grid shows the employee's day as present (P)", code === 'P' && ((await cell.getAttribute('class')) ?? '').includes('ts-P'), `day ${t.day} = ${code}`);

  const earlier = (await row.locator('td').allInnerTexts()).slice(0, t.day - 1).map((x) => x.trim());
  check('days before the start date are blank, never absent', earlier.every((x) => x === ''), earlier.join('|'));
  const ahead = t.day + 7;
  if (ahead <= (await row.locator('td').count()) - 5) {
    const next = (await row.locator('td').nth(ahead - 1).innerText()).trim();
    check('the same working day next week is not counted as absent yet', next === '', `day ${ahead} = "${next}"`);
  }
  await a.getByTestId('ts-format').click();
  await a.locator('[role=option][data-value=csv]').click();
  const [download] = await Promise.all([a.waitForEvent('download', { timeout: 20000 }), a.getByTestId('ts-download').click()]);
  const csv = await readFile(await download.path(), 'utf8');
  const line = csv.split(/\r?\n/).find((l) => l.includes(emp.last)) ?? '';
  check('the CSV export downloads', /\.csv$/i.test(download.suggestedFilename()) && csv.length > 0, download.suggestedFilename());
  check("the CSV has the employee's row with the present day", line.split(/[;,]/).map((x) => x.replace(/"/g, '').trim()).includes('P'), line.slice(0, 160));
  await actx.close();
} catch (err) {
  console.log('FAILED  unexpected error :: ' + String(err).split('\n')[0]);
  exit = 1;
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
if (results.some((r) => !r)) exit = 1;
console.log(exit === 0 ? 'ATTENDANCE E2E: ALL PASSED' : 'ATTENDANCE E2E: FAILURES');
process.exit(exit);
