// End-to-end: what happens inside a call with a host and two participants, all real users in real browsers (fake camera and
// microphone) against the real API, LiveKit and object storage.
//  1. Screen share: the host shares, both participants get the shared screen as live video; stopping takes it away.
//  2. Reactions: a participant reacts and the others see the emoji on that person's tile.
//  3. Chat files: a file sent by the host arrives as a chip the others can download with the same bytes; the EICAR antivirus
//     test file is refused and the sender is told the antivirus rejected it.
//  4. Local recording: the host records in their own browser; everyone sees the recording badge with the host's name; stopping
//     downloads a non-empty video file.
//  5. Host controls: mute all, make co-host (the co-host gets the host tools), remove (the person is told and cannot come back),
//     lock (a new joiner is refused; after unlocking the same person reaches the waiting room).
// The clamd antivirus is the e2e stub (apps/e2e/clamd-stub.mjs): every file is scanned, only EICAR is "infected".
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { BASE, createUser, launchBrowser, newEnglishContext, openJoin } from './kc.mjs';

const SECRET = 'input[type=password], input[data-1p-ignore]';
const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
const yes = (p) => p.then(() => true, () => false);

const browser = await launchBrowser();

async function signIn(who) {
  const ctx = await newEnglishContext(browser, { permissions: ['camera', 'microphone'], viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    localStorage.setItem('skipPreJoin', '1');
    // A save dialog cannot be answered in a headless browser: record into memory, which downloads the file at the end.
    try {
      delete window.showSaveFilePicker;
      window.showSaveFilePicker = undefined;
    } catch {
      /* not there */
    }
    // Headless Chromium may have no screen to capture: then share a drawn canvas instead (the publish path stays the real one).
    const md = navigator.mediaDevices;
    const real = md?.getDisplayMedia?.bind(md);
    if (md) {
      md.getDisplayMedia = async (o) => {
        try {
          if (real) return await real(o);
        } catch {
          /* fall back below */
        }
        window.__fakeScreen = true;
        const c = document.createElement('canvas');
        c.width = 1280;
        c.height = 720;
        const g = c.getContext('2d');
        let n = 0;
        setInterval(() => {
          g.fillStyle = `hsl(${(n += 7) % 360},60%,45%)`;
          g.fillRect(0, 0, c.width, c.height);
          g.fillStyle = '#fff';
          g.font = '64px sans-serif';
          g.fillText(`shared screen ${n}`, 80, 360);
        }, 100);
        return c.captureStream(10);
      };
    }
  });
  const page = await ctx.newPage();
  await page.goto(BASE + '/app');
  const signInButton = page.getByRole('button', { name: /^(Sign in|Kirish|Войти)$/ });
  await page.locator('#username').or(signInButton).first().waitFor({ timeout: 30000 });
  if (await signInButton.isVisible()) await signInButton.click();
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', who.username);
  await page.fill('#password', who.password);
  await page.click('#kc-login');
  await page.waitForSelector('.home', { timeout: 30000 });
  return { ctx, page, name: who.name };
}

/** Joins from the home screen; returns 'call', 'waiting' or the error text shown on the join form. */
async function join(page, code, pass) {
  await openJoin(page);
  await page.fill('input[inputmode=numeric]', code);
  const form = page.locator('[data-testid=join-form]');
  await form.getByRole('button').click();
  const outcome = async () => {
    await page.locator('.call, [data-testid=waiting], [role=alert]').or(form.locator(SECRET)).first().waitFor({ timeout: 20000 });
    if (await page.locator('.call').count()) return 'call';
    if (await page.getByTestId('waiting').count()) return 'waiting';
    if (await form.locator(SECRET).count()) return 'passcode';
    return (await page.locator('[role=alert]').first().innerText()).trim();
  };
  let r = await outcome();
  if (r === 'passcode') {
    await form.locator(SECRET).fill(pass);
    await form.getByRole('button').click();
    await page.waitForTimeout(500);
    r = await outcome();
  }
  return r;
}

const tag = randomBytes(3).toString('hex');
const people = {};
for (const [k, first] of [['host', 'Hana'], ['a', 'Aziz'], ['b', 'Bekzod'], ['late', 'Dilnoza']]) {
  const u = await createUser({ firstName: first, lastName: tag });
  people[k] = { ...u, name: `${first} ${tag}` };
}
let exit = 0;
const opened = [];
try {
  const host = await signIn(people.host);
  const a = await signIn(people.a);
  const b = await signIn(people.b);
  opened.push(host, a, b);

  // Set-up: a passcode-protected meeting (some organizations require one); the host admits both participants.
  const title = `E2E host ${tag}`;
  const pass = `pw-${tag}`;
  await host.page.getByTestId('new-meeting').click();
  await host.page.fill('[data-testid=meeting-title]', title);
  await host.page.locator('dialog[open]').locator(SECRET).fill(pass);
  await host.page.getByRole('button', { name: /Create|Yaratish|Создать/ }).click();
  await host.page.waitForSelector(`li:has-text("${title}")`);
  const code = (await host.page.locator(`li:has-text("${title}") .code`).innerText()).replace(/\D/g, '');
  check('set-up: the host joins the new meeting', (await join(host.page, code, pass)) === 'call');
  for (const p of [a, b]) {
    const r = await join(p.page, code, pass);
    if (r === 'waiting') {
      const req = host.page.locator(`[data-testid=join-request]:has-text("${p.name}")`);
      await req.waitFor({ timeout: 20000 });
      await req.locator('button[data-variant="primary"]').click();
    }
    await p.page.waitForSelector('.call', { timeout: 30000 });
  }
  const tiles = (p, n) => p.page.waitForFunction((n) => document.querySelectorAll('.grid .tile:not(.share)').length === n, n, { timeout: 30000 });
  await Promise.all([host, a, b].map((p) => tiles(p, 3)));
  check('set-up: host and two participants all see three people', true);

  // 1. Screen share.
  await host.page.getByTestId('share').click();
  await host.page.getByTestId('share-start').click({ timeout: 5000 }).catch(() => undefined); // the "what to share" dialog, when shown
  await host.page.getByTestId('share-note').waitFor({ timeout: 20000 });
  const fake = await host.page.evaluate(() => Boolean(window.__fakeScreen));
  check('the host shares the screen and is told so', true, fake ? 'canvas stand-in (no screen in this headless browser)' : 'real screen capture');
  for (const p of [a, b]) {
    const seen = await yes(p.page.waitForFunction(() => Array.from(document.querySelectorAll('.tile.share video')).some((v) => v.videoWidth > 0 && !v.paused), null, { timeout: 30000 }));
    check(`${p === a ? 'first' : 'second'} participant sees the shared screen as live video`, seen);
  }
  await host.page.getByTestId('share-stop').first().click();
  check('stopping the share takes it away for the others', await yes(a.page.waitForFunction(() => !document.querySelector('.tile.share'), null, { timeout: 20000 })));

  // 2. Reactions.
  await a.page.getByTestId('reactions').click();
  const emoji = a.page.locator('[data-testid^="react-"]').first();
  const e = (await emoji.innerText()).trim();
  await emoji.click();
  for (const p of [host, b]) {
    const shown = await yes(p.page.locator(`.tile:has-text("${a.name}") [data-testid=reaction]`).filter({ hasText: e }).first().waitFor({ timeout: 10000 }));
    check(`a reaction from a participant shows on their tile for the ${p === host ? 'host' : 'other participant'}`, shown, e);
  }

  // 3. Chat files.
  const content = `notes from ${tag}\n`.repeat(50);
  await host.page.getByTestId('chat-toggle').click();
  await host.page.getByTestId('file-input').setInputFiles({ name: `notes-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await a.page.getByTestId('chat-toggle').click();
  const chip = a.page.locator(`[data-testid=file-chip]:has-text("notes-${tag}.txt")`);
  const arrived = await yes(chip.waitFor({ timeout: 20000 }));
  check('a file sent in the chat arrives for the others as a file chip', arrived);
  if (arrived) {
    const [dl] = await Promise.all([a.page.waitForEvent('download', { timeout: 20000 }), chip.click()]);
    const got = await readFile(await dl.path(), 'utf8');
    check('the participant downloads exactly the bytes that were sent (decrypted)', got === content && dl.suggestedFilename() === `notes-${tag}.txt`, dl.suggestedFilename());
  }
  const eicar = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
  await host.page.getByTestId('file-input').setInputFiles({ name: `eicar-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from(eicar) });
  const refused = await yes(host.page.getByText('rejected by the antivirus').first().waitFor({ timeout: 20000 }));
  await a.page.waitForTimeout(1500);
  check('an infected file is refused, the sender is told why and nobody receives it', refused && (await a.page.locator(`[data-testid=file-chip]:has-text("eicar-${tag}")`).count()) === 0);
  await host.page.getByTestId('chat-toggle').click();
  await a.page.getByTestId('chat-toggle').click();

  // 4. Local recording.
  await host.page.getByTestId('record').click();
  await host.page.getByTestId('rec-confirm').click({ timeout: 10000 });
  await host.page.getByTestId('lrec-panel').waitFor({ timeout: 15000 });
  check('the host starts a local recording, kept in this browser', /memory/i.test(await host.page.getByTestId('lrec-where').innerText()));
  for (const p of [a, b]) {
    const badge = await yes(p.page.locator('[data-testid=rec-badge]').filter({ hasText: host.name }).waitFor({ timeout: 15000 }));
    check(`${p === a ? 'first' : 'second'} participant sees the recording badge with the host's name`, badge);
  }
  await host.page.waitForTimeout(4000);
  const [rec] = await Promise.all([host.page.waitForEvent('download', { timeout: 30000 }), host.page.getByTestId('lrec-stop').click()]);
  const recBytes = (await readFile(await rec.path())).length;
  check('stopping the recording downloads a non-empty video file', recBytes > 10_000 && /\.(webm|mp4|mkv)$/i.test(rec.suggestedFilename()), `${rec.suggestedFilename()} ${recBytes} bytes`);
  check('the recording badge goes away for the others', await yes(a.page.waitForFunction(() => !document.querySelector('[data-testid=rec-badge]'), null, { timeout: 15000 })));

  // 5a. Mute all.
  for (const p of [a, b]) {
    const mic = p.page.getByTestId('mic');
    if ((await mic.getAttribute('data-off')) !== null) await mic.click();
    await p.page.waitForFunction(() => document.querySelector('[data-testid=mic]')?.getAttribute('data-off') === null, null, { timeout: 10000 });
  }
  await host.page.waitForTimeout(1500);
  const hostMicBefore = await host.page.getByTestId('mic').getAttribute('data-off');
  await host.page.getByTestId('people-toggle').click();
  await host.page.getByTestId('mute-all').click();
  await host.page.getByTestId('mute-all-confirm').click();
  for (const p of [a, b]) {
    const muted = await yes(p.page.waitForFunction(() => document.querySelector('[data-testid=mic]')?.getAttribute('data-off') !== null, null, { timeout: 15000 }));
    check(`mute all turns off the ${p === a ? 'first' : 'second'} participant's microphone`, muted);
  }
  await host.page.waitForTimeout(1000);
  check("mute all leaves the host's own microphone as it was", (await host.page.getByTestId('mic').getAttribute('data-off')) === hostMicBefore);

  // 5b. Co-host.
  const menuOf = (name) => host.page.locator(`[data-testid=roster-person]:has-text("${name}")`).getByTestId('roster-menu');
  check('before: a participant has no host tools', (await a.page.getByTestId('lock').count()) === 0);
  await menuOf(a.name).click();
  await host.page.getByTestId('pm-cohost').click();
  check('a participant made co-host gets the host tools (lock button)', await yes(a.page.getByTestId('lock').waitFor({ timeout: 20000 })));

  // 5c. Remove.
  await menuOf(b.name).click();
  await host.page.getByTestId('pm-remove').click();
  await host.page.getByTestId('remove-confirm').click();
  check('the removed participant is told the host removed them', await yes(b.page.getByText('removed you from the meeting').first().waitFor({ timeout: 20000 })));
  check('the others now see two people', await yes(tiles(host, 2)));
  await b.page.goto(BASE + '/app');
  await b.page.waitForSelector('.home', { timeout: 30000 });
  const back = await join(b.page, code, pass);
  check('a removed participant cannot join again', /removed/i.test(back), back);

  // 5d. Lock.
  await host.page.getByTestId('lock').click();
  check('the host locks the meeting', await yes(host.page.waitForFunction(() => document.querySelector('[data-testid=lock]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 10000 })));
  check('the co-host sees it locked too', await yes(a.page.waitForFunction(() => document.querySelector('[data-testid=lock]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 15000 })));
  const late = await signIn(people.late);
  opened.push(late);
  const refusedLate = await join(late.page, code, pass);
  check('a new joiner is refused while the meeting is locked', /locked/i.test(refusedLate) && (await late.page.locator('.call, [data-testid=waiting]').count()) === 0, refusedLate);
  await host.page.getByTestId('lock').click();
  await host.page.waitForFunction(() => document.querySelector('[data-testid=lock]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 10000 });
  const afterUnlock = await join(late.page, code, pass);
  check('after unlocking the same person gets in (waiting room or call)', afterUnlock === 'waiting' || afterUnlock === 'call', afterUnlock);
} catch (err) {
  console.log('FAILED  unexpected error :: ' + String(err).split('\n')[0]);
  exit = 1;
} finally {
  for (const p of opened) await p.ctx.close().catch(() => undefined);
  for (const u of Object.values(people)) await u.cleanup().catch(() => undefined);
  await browser.close();
}
if (results.some((r) => !r)) exit = 1;
console.log(exit === 0 ? 'E2E: ALL PASSED' : 'E2E: FAILURES');
process.exit(exit);
