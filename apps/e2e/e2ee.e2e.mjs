// End-to-end: end-to-end encrypted meetings (real browsers, real LiveKit; run by the integrator on the real stack).
//
//  1. The host creates a meeting: no switch and no key dialog, encryption is simply on (badge, announcement).
//  2. A member opens the short link (signs in on the way) and sees the host's video: a pixel check proves real frames were
//     decrypted (not black, not a flat colour, moving content). Polls and the whiteboard arrive too.
//  3. A third person joins by the CODE alone and gets the video as well; all three see the same security code.
//  4. Chat works; what was said never appears in any request, and a reload brings it back from the sealed history.
//  5. Background blur still works with encryption on (the processor runs before encoding).
//  6. Recording is the normal local one; file attach is not offered and the reason is shown.
//  7. When someone leaves, the others make new keys, the code changes the same way for both, the video goes on.
//  8. A meeting from before, with the key in its link: the link lets a person in, the code alone shows the explanatory gate
//     (no video, no media connection) until the full link is pasted, and that key never crosses the wire.
//  9. A plain meeting says "not encrypted".
import { randomBytes } from 'node:crypto';
import { BASE, createByApi, createUser, launchBrowser, newEnglishContext, openJoin } from './kc.mjs';

const results = [];
const check = (name, ok, d = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASSED' : 'FAILED'}  ${name}${d ? ' :: ' + d : ''}`);
};
const PASSWORD = process.env.DEMO_USER_PASSWORD;
if (!PASSWORD) throw new Error('DEMO_USER_PASSWORD is required (source scripts/devenv.sh)');
const browser = await launchBrowser();

/** Everything a context sends: URLs, headers, bodies, WebSocket URLs. Searched for the key at the end. */
const wire = [];
async function open(username, password, label, url = BASE + '/app') {
  const ctx = await newEnglishContext(browser, { permissions: ['camera', 'microphone'] });
  await ctx.addInitScript(() => localStorage.setItem('skipPreJoin', '1'));
  const page = await ctx.newPage();
  const sockets = [];
  ctx.on('request', (req) => {
    // Playwright reports the fragment of a navigation in url(), but a browser never puts it on the wire: compare what is sent.
    wire.push({ label, kind: 'request', text: [req.url().split('#')[0], JSON.stringify(req.headers()), req.postData() ?? ''].join('\n') });
  });
  page.on('websocket', (ws) => {
    sockets.push(ws.url());
    wire.push({ label, kind: 'websocket', text: ws.url() });
  });
  await page.goto(url);
  // A join link opens the guest/sign-in choice ("Sign in and join"); the plain app opens "Sign in".
  // Since #292 /app goes straight to the sign-in page; a join link (or an older build) may still show the sign-in button first.
  const signInButton = page.getByRole('button', { name: /^(Sign in|Kirish|Войти)( and join)?$/ });
  await page.locator('#username').or(signInButton).first().waitFor({ timeout: 30000 });
  if (await signInButton.isVisible()) await signInButton.click();
  await page.waitForSelector('#username', { timeout: 30000 });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('#kc-login');
  // "Sign in and join" goes straight on to the meeting after sign-in; the plain app ends at the home screen.
  await page.waitForSelector('.home, .call', { timeout: 30000 });
  return { ctx, page, sockets };
}
const joinByCode = async (page, text) => {
  const form = page.locator('[data-testid=join-form]');
  await openJoin(page);
  await form.locator('input[inputmode=numeric]').fill(text);
  await form.getByRole('button').click();
};
const waitCall = (page) => page.waitForSelector('.call', { timeout: 30000 });
/**
 * Waits until every remote tile's video plays (at least one). With several remote people the first tile in the DOM may still
 * be decoding while another already plays, so the wait and the measurement below look at the same, playing elements.
 */
const remoteVideosPlaying = (page) =>
  page.waitForFunction(() => {
    const vs = Array.from(document.querySelectorAll('.tile[data-identity]')).slice(1).map((t) => t.querySelector('video')).filter(Boolean);
    return vs.length > 0 && vs.every((v) => v.videoWidth > 0 && !v.paused);
  }, null, { timeout: 40000 }).then(() => true).catch(() => false);
/**
 * True when a remote (unmuted) video element shows real, changing, non-black pixels. `who`: one remote person's identity
 * (with three people "the first remote tile" is not always the host).
 */
const remoteVideoAlive = (page, who = null) =>
  page.evaluate(async (who) => {
    // the local tile is first in the DOM; remote videos are muted on purpose (their audio plays in a separate <audio>)
    const vs = Array.from(document.querySelectorAll('.tile[data-identity]')).slice(1).filter((t) => !who || t.getAttribute('data-identity') === who).map((t) => t.querySelector('video')).filter(Boolean);
    const v = vs.find((x) => x.videoWidth > 0 && !x.paused);
    if (!v) return { ok: false, why: `no playing remote video: ${vs.map((x) => `${x.videoWidth}x${x.videoHeight} paused=${x.paused} ready=${x.readyState}`).join('; ') || 'no remote video element'}` };
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const g = c.getContext('2d', { willReadFrequently: true });
    const grab = () => {
      g.drawImage(v, 0, 0, 160, 90);
      return Array.from(g.getImageData(0, 0, 160, 90).data);
    };
    const first = grab();
    const mean = first.reduce((a, b) => a + b, 0) / first.length;
    const spread = new Set(first.filter((_, i) => i % 4 !== 3)).size; // distinct channel values: a flat or black frame has very few
    // Moving means some later frame differs. Watch up to 3 s: right after it starts, an encrypted stream can hold one picture
    // for about a second until the next key frame decrypts.
    const decoded = () => v.getVideoPlaybackQuality?.().totalVideoFrames ?? -1;
    const d0 = decoded();
    let changed = false;
    for (let k = 0; k < 20 && !changed; k++) {
      await new Promise((r) => setTimeout(r, 150));
      const f = grab();
      for (let i = 0; i < f.length && !changed; i += 97) if (Math.abs(f[i] - first[i]) > 12) changed = true;
    }
    return { ok: mean > 8 && spread > 12 && changed, why: `mean=${mean.toFixed(1)} distinct=${spread} changed=${changed} decodedFrames=${d0}->${decoded()}` };
  }, who);
/** The security code behind the E2EE badge, once everyone in the call is announced (stage 2). */
async function securityCodeOf(page) {
  await page.getByTestId('e2ee-badge').click();
  const ready = page.locator('[data-testid=e2ee-code][data-ready=true]');
  const ok = await ready.waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  const text = ok ? (await ready.innerText()).trim() : '';
  await page.keyboard.press('Escape');
  return text;
}
const sharpness = (page, who = null) =>
  page.evaluate(async (who) => {
    const v = Array.from(document.querySelectorAll('.tile[data-identity]')).slice(1).filter((t) => !who || t.getAttribute('data-identity') === who).map((t) => t.querySelector('video')).find(Boolean);
    const W = 640;
    const H = 360;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    let total = 0;
    for (let k = 0; k < 6; k++) {
      g.drawImage(v, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      let hard = 0;
      for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[i - 4]) + Math.abs(d[i + 1] - d[i - 3]) + Math.abs(d[i + 2] - d[i - 2]) > 40) hard++;
      total += (hard / (d.length / 4)) * 1000;
      await new Promise((r) => setTimeout(r, 120));
    }
    return total / 6;
  }, who);

const member = await createUser();
const stranger = await createUser();
let exit = 0;
try {
  // 1. The host creates a meeting.
  const host = await open('user.demo', PASSWORD, 'host');
  const title = `E2EE ${Date.now()}`;
  await host.page.getByTestId('new-meeting').click();
  await host.page.fill('[data-testid=meeting-title]', title);
  await host.page.getByTestId('waiting-room').uncheck();
  check('the dialog has no encryption switch and says encryption is automatic', (await host.page.getByTestId('e2ee-toggle').count()) === 0 && (await host.page.getByTestId('e2ee-auto').count()) === 1);
  await host.page.getByRole('button', { name: /Create|Yaratish|Создать/ }).click();
  await host.page.waitForSelector(`li:has-text("${title}")`);
  const code = (await host.page.locator(`li:has-text("${title}") .code`).innerText()).replace(/\D/g, '');
  const link = `${new URL(BASE).origin}/j/${code}`;
  await joinByCode(host.page, code);
  await waitCall(host.page);
  check('the host sees the E2EE badge', (await host.page.getByTestId('e2ee-badge').count()) === 1);
  const announced = await host.page.waitForFunction(() => /encryption is on|shifrlash yoqilgan|шифрование включено/i.test(document.querySelector('[data-testid=e2ee-status]')?.textContent ?? ''), null, { timeout: 20000 }).then(() => true).catch(() => false);
  check('the encryption state is announced (aria-live) once confirmed', announced);
  check('the live region is polite', (await host.page.getByTestId('e2ee-status').getAttribute('aria-live')) === 'polite');

  // 2. A member follows the short link (signing in on the way).
  const mem = await open(member.username, member.password, 'member', link);
  await waitCall(mem.page);
  check('after sign-in the member is taken into the meeting from the link', true);
  await mem.page.waitForFunction(() => document.querySelectorAll('.grid .tile[data-identity]').length >= 2, null, { timeout: 40000 });
  await remoteVideosPlaying(mem.page);
  const alive = await remoteVideoAlive(mem.page);
  check('the member sees the host video: decrypted, not black or flat, and moving', alive.ok, alive.why);
  check('the member sees the E2EE badge', (await mem.page.getByTestId('e2ee-badge').count()) === 1);

  // 2b. Polls and the whiteboard travel over the data channel, which is encrypted as well: they must still arrive.
  const openMore = async (page, id) => {
    if (!(await page.getByTestId(id).isVisible().catch(() => false))) await page.getByTestId('more').click();
    await page.getByTestId(id).waitFor({ state: 'visible', timeout: 10000 });
  };
  await openMore(host.page, 'polls-toggle');
  await host.page.getByTestId('polls-toggle').click();
  await host.page.getByTestId('poll-new').click();
  await host.page.getByTestId('poll-question').fill('Encrypted poll?');
  await host.page.getByTestId('poll-option').nth(0).fill('Yes');
  await host.page.getByTestId('poll-option').nth(1).fill('No');
  await host.page.getByTestId('poll-launch').click();
  const pollArrived = await mem.page.waitForSelector('[data-testid=poll-notice]', { timeout: 15000 }).then(() => true).catch(() => false);
  check('E2EE: a poll reaches the member over the encrypted data channel', pollArrived);
  if (pollArrived) {
    await mem.page.getByTestId('poll-notice-open').click();
    await mem.page.getByTestId('poll-choice').first().click();
    await mem.page.getByTestId('poll-vote').click();
    const counted = await host.page.waitForFunction(() => document.querySelector('[data-testid=poll-voters]')?.textContent.includes('1'), null, { timeout: 15000 }).then(() => true).catch(() => false);
    check('E2EE: the member’s vote reaches the host', counted);
  }
  await host.page.keyboard.press('Escape');
  await openMore(host.page, 'board-toggle');
  await host.page.getByTestId('board-toggle').click();
  await host.page.getByTestId('board-canvas').locator('canvas').first().waitFor({ state: 'visible', timeout: 60000 });
  check('E2EE: the whiteboard says it is end-to-end encrypted', /encrypted|shifrlangan|шифрованием/i.test(await host.page.getByTestId('board-mode').innerText()));
  const boardCount = (p) => p.evaluate(() => window.__davraBoard?.count() ?? -1);
  // The editor loads lazily: draw, and draw again only if the host's own board did not register the shape (the gesture
  // landed before the editor was ready). The check below is unchanged: the member must receive and decrypt it.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await host.page.locator('label:has([data-testid=toolbar-ellipse])').click();
    // Measured on every attempt: the panel may still have been settling when the previous gesture was aimed.
    const box = await host.page.getByTestId('board-canvas').boundingBox();
    await host.page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.45);
    await host.page.mouse.down();
    await host.page.mouse.move(box.x + box.width * 0.45 + 120, box.y + box.height * 0.45 + 80, { steps: 6 });
    await host.page.mouse.up();
    const registered = await host.page.waitForFunction(() => window.__davraBoard?.count() >= 1, null, { timeout: 5000 }).then(() => true).catch(() => false);
    if (registered) break;
    const state = await host.page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return { under: el && `${el.tagName}.${el.className}`, ellipse: document.querySelector('[data-testid=toolbar-ellipse]')?.checked };
    }, [box.x + box.width * 0.45, box.y + box.height * 0.45]);
    console.log(`board: the host's editor did not register the shape on attempt ${attempt}: ${JSON.stringify({ box, ...state })}`);
  }
  const drawn = await mem.page.waitForFunction(() => window.__davraBoard?.count() === 1, null, { timeout: 15000 }).then(() => true).catch(() => false);
  check('E2EE: the host’s drawing reaches the member (decrypted)', drawn, `host board=${await boardCount(host.page)} member board=${await boardCount(mem.page)}`);
  await host.page.keyboard.press('Escape');

  // 3. A third person comes by the code alone: nothing is asked, and the video opens.
  const str = await open(stranger.username, stranger.password, 'stranger');
  await joinByCode(str.page, code);
  await waitCall(str.page);
  check('joining by code alone needs no key', (await str.page.getByTestId('e2ee-gate').count()) === 0);
  await str.page.waitForFunction(() => document.querySelectorAll('.grid .tile[data-identity]').length >= 3, null, { timeout: 40000 });
  await remoteVideosPlaying(str.page);
  const strAlive = await remoteVideoAlive(str.page);
  check('the person who came by code sees decrypted, moving video', strAlive.ok, strAlive.why);

  // Stage 2: one sender key per person, exchanged through the API as ciphertext. All three see the same security code.
  const codes3 = [await securityCodeOf(host.page), await securityCodeOf(mem.page), await securityCodeOf(str.page)];
  check('stage 2: the three people see the same security code (three groups of four digits)', /^\d{4} \d{4} \d{4}$/.test(codes3[0]) && codes3.every((c) => c === codes3[0]), codes3.join(' / '));

  // 4. Chat over the encrypted data channel; no file attach.
  await host.page.getByTestId('chat-toggle').click();
  await mem.page.getByTestId('chat-toggle').click();
  check('file attach is not offered in an encrypted meeting and the reason is shown', (await host.page.getByTestId('attach').count()) === 0 && (await host.page.getByTestId('e2ee-nofiles').count()) === 1);
  await host.page.fill('[data-testid=chat-input]', 'secret hello');
  await host.page.keyboard.press('Enter');
  const got = await mem.page.waitForFunction(() => Array.from(document.querySelectorAll('[data-testid=chat-line]')).some((l) => l.textContent?.includes('secret hello')), null, { timeout: 20000 }).then(() => true).catch(() => false);
  check('chat reaches the other participant through the encrypted data channel', got);
  await mem.page.waitForTimeout(1500); // the sender keeps a sealed copy on the server
  await mem.page.reload();
  await waitCall(mem.page);
  if (!(await mem.page.getByTestId('chat-input').isVisible().catch(() => false))) await mem.page.getByTestId('chat-toggle').click();
  const back = await mem.page.waitForFunction(() => Array.from(document.querySelectorAll('[data-testid=chat-line]')).some((l) => l.textContent?.includes('secret hello')), null, { timeout: 30000 }).then(() => true).catch(() => false);
  check('after a reload the chat comes back from the sealed history', back);
  const spoken = wire.filter((w) => /secret hello|Encrypted poll\?/.test(w.text));
  check('neither the chat message nor the poll question is in any request', spoken.length === 0, spoken.map((w) => w.label).join(','));
  await mem.page.waitForFunction(() => document.querySelectorAll('.grid .tile[data-identity]').length >= 3, null, { timeout: 40000 });
  await remoteVideosPlaying(mem.page);

  // 6. Recording is made in the recorder's own browser (owner decision 2026-12-15): the server never records, so an encrypted
  // meeting offers the normal record control and nothing is sent in the clear. The old server-side refusal note is gone.
  await host.page.getByTestId('more').click();
  const rec = host.page.getByTestId('record');
  check('the record control is the normal local one: shown, enabled, and no server-recording refusal note', (await rec.count()) === 1 && (await rec.getAttribute('aria-disabled')) === null && (await host.page.getByTestId('rec-e2ee-note').count()) === 0);

  // 5. Background blur with E2EE on. The stranger is in the call now, so the member's view is measured on the host's tile.
  const hostId = await host.page.locator('.tile[data-identity]').first().getAttribute('data-identity');
  const before = await sharpness(mem.page, hostId);
  if (!(await host.page.getByTestId('blur').isVisible())) await host.page.getByTestId('more').click();
  await host.page.locator('label:has([data-testid=blur])').click();
  const blurOn = await host.page.waitForFunction(() => document.querySelector('[data-testid=blur]')?.getAttribute('data-state') === 'true', null, { timeout: 60000 }).then(() => true).catch(() => false);
  check('the blur toggle turns on in an encrypted meeting', blurOn);
  await mem.page.waitForTimeout(4000);
  const alive2 = await remoteVideoAlive(mem.page, hostId);
  check('the member still receives live decrypted video while the host is blurred', alive2.ok, alive2.why);
  const after = await sharpness(mem.page, hostId);
  check('the received picture is measurably softer (the blur ran before encoding)', after < before * 0.9, `sharpness ${before.toFixed(2)} -> ${after.toFixed(2)}`);

  // Stage 2: the stranger leaves; the others make new keys (the stranger gets none), the code changes the same way for both,
  // and the member still sees the host's video through the new keys.
  await str.ctx.close();
  await mem.page.waitForFunction(() => document.querySelectorAll('.grid .tile[data-identity]').length === 2, null, { timeout: 30000 });
  await mem.page.waitForTimeout(6000); // re-key (1 s), hand-over, switch after 2 s
  const codes2 = [await securityCodeOf(host.page), await securityCodeOf(mem.page)];
  check('stage 2: after someone leaves, both remaining people see the same new code', codes2[0] !== '' && codes2[0] === codes2[1] && codes2[0] !== codes3[0], codes2.join(' / '));
  const afterLeave = await remoteVideoAlive(mem.page, hostId);
  check('stage 2: after the re-key the member still receives live decrypted video', afterLeave.ok, afterLeave.why);

  await mem.ctx.close();
  await host.ctx.close();

  // 8. A meeting from before encryption became automatic: its key is in the link.
  const h2 = await open('user.demo', PASSWORD, 'host2');
  const key = randomBytes(32).toString('base64url');
  const old = await createByApi(h2.page, { title: `Link key ${Date.now()}`, waitingRoom: false, e2ee: true });
  const oldLink = `${new URL(BASE).origin}/j/${old.code}#k=${key}`;
  await joinByCode(h2.page, old.code);
  await h2.page.waitForSelector('[data-testid=e2ee-gate]', { timeout: 20000 });
  check('by code alone such a meeting shows the gate and why', (await h2.page.getByTestId('e2ee-gate').innerText()).length > 40);
  await h2.page.waitForTimeout(2000);
  check('no call screen, no video element and no media connection behind the gate', (await h2.page.locator('.call').count()) === 0 && (await h2.page.locator('video').count()) === 0 && !h2.sockets.some((u) => /livekit|\/rtc/i.test(u)), h2.sockets.join(','));
  await h2.page.getByTestId('e2ee-gate-input').fill(`https://x.example/j/${old.code}#k=wrong`);
  await h2.page.getByTestId('e2ee-gate-submit').click();
  check('a link without a valid key is refused with an explanation', (await h2.page.getByTestId('e2ee-gate').count()) === 1);
  await h2.page.getByTestId('e2ee-gate-input').fill(oldLink);
  await h2.page.getByTestId('e2ee-gate-submit').click();
  await waitCall(h2.page);
  const m2 = await open(member.username, member.password, 'member2', oldLink);
  await waitCall(m2.page);
  check('the full link lets a person in; the address bar does not keep the key', !m2.page.url().includes(key));
  await m2.page.waitForFunction(() => document.querySelectorAll('.grid .tile[data-identity]').length >= 2, null, { timeout: 40000 });
  await remoteVideosPlaying(m2.page);
  const oldAlive = await remoteVideoAlive(m2.page);
  check('and shows decrypted, moving video', oldAlive.ok, oldAlive.why);
  const leaks = wire.filter((w) => w.text.includes(key) || w.text.includes(encodeURIComponent(key)));
  check('no request URL, header, body or WebSocket URL of any context contained the key', leaks.length === 0, leaks.map((l) => `${l.label}:${l.kind}`).join(','));
  check('requests were observed at all (the check is not vacuous)', wire.length > 50, String(wire.length));
  await m2.ctx.close();
  await h2.ctx.close();

  // 9. A plain meeting (made through the API) says so.
  const h3 = await open('user.demo', PASSWORD, 'host3');
  const plain = await createByApi(h3.page, { title: `Plain ${Date.now()}`, waitingRoom: false, e2ee: false });
  await joinByCode(h3.page, plain.code);
  await waitCall(h3.page);
  check('a plain meeting has no E2EE badge and no gate, and says it is not encrypted', (await h3.page.getByTestId('e2ee-badge').count()) === 0 && (await h3.page.getByTestId('e2ee-gate').count()) === 0 && (await h3.page.getByTestId('e2ee-plain').count()) === 1);
  await h3.ctx.close();
} catch (e) {
  console.log('FAILED  unexpected error :: ' + String(e).split('\n')[0]);
  exit = 1;
} finally {
  await browser.close();
  await member.cleanup();
  await stranger.cleanup();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(exit || (failed ? 1 : 0));
