// How the API, the database and the sign-in service behave when many people arrive together (the start of a working day).
// Runs against the throw-away stack of apps/e2e/ci-stack.sh with its processes pinned to two cores, never against production.
//   1. Sign-in: people sign in through the identity provider's form (password hashing is the expensive part).
//   2. Home: the calls the home screen makes are recorded once in a real browser, then replayed for many people at once.
//   3. Everybody joins the same meeting at the same moment.
// The per-address ceiling is raised for the run (all people share one address here); what it means for an office behind one
// address is worked out from the number of calls and printed.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { BASE, createUser, launchBrowser, newEnglishContext } from '../e2e/kc.mjs';

const PEOPLE = Number(process.env.LT_PEOPLE ?? 100);
const OFFICE_CEILING = 1200; // RATE_LIMIT_IP_PER_MINUTE, the production default
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? NaN;
const ms = (x) => `${Math.round(x)} ms`;
const out = [];
const say = (l) => {
  console.log(l);
  out.push(l);
};
let bad = 0;

/** Runs `job(i)` for i in 0..n-1, at most `width` at a time. */
async function pool(n, width, job) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, width) }, async () => { while (next < n) await job(next++); }));
}

/** Signs a person in like a browser does (authorization code with PKCE); returns the access token. */
async function signIn({ username, password }) {
  const jar = new Map();
  const go = async (url, init = {}) => {
    const r = await fetch(url, { redirect: 'manual', ...init, headers: { ...init.headers, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    return r;
  };
  const oidc = `${BASE}/auth/realms/davrabox/protocol/openid-connect`;
  const verifier = randomBytes(32).toString('base64url');
  const client = { client_id: 'davrabox-web', redirect_uri: `${BASE}/app` };
  const q = new URLSearchParams({ ...client, response_type: 'code', scope: 'openid', state: 's', nonce: 'n', code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') });
  const form = await (await go(`${oidc}/auth?${q}`)).text();
  const action = /action="([^"]+login-actions\/authenticate[^"]*)"/.exec(form)?.[1]?.replaceAll('&amp;', '&');
  if (!action) throw new Error('no sign-in form');
  const back = await go(action, { method: 'POST', body: new URLSearchParams({ username, password, credentialId: '' }) });
  const code = new URL(back.headers.get('location') ?? 'x:').searchParams.get('code');
  if (!code) throw new Error(`sign-in refused (${back.status})`);
  const t = await (await go(`${oidc}/token`, { method: 'POST', body: new URLSearchParams({ ...client, grant_type: 'authorization_code', code, code_verifier: verifier }) })).json();
  if (!t.access_token) throw new Error('no token');
  return t.access_token;
}

const users = [];
await pool(PEOPLE, 8, async (i) => void (users[i] = await createUser({ firstName: 'Load', lastName: String(i) })));

// ---- 1. sign-in ----
say(`\n### Sign-in, ${PEOPLE} people\n\n| at the same time | per second | p50 | p95 | failed |\n|--:|--:|--:|--:|--:|`);
for (const width of [5, 20, PEOPLE]) {
  const took = [];
  let failed = 0;
  const t0 = performance.now();
  await pool(PEOPLE, width, async (i) => {
    const t = performance.now();
    try {
      users[i].token = await signIn(users[i]);
      took.push(performance.now() - t);
    } catch (e) {
      if (!failed++) console.log('sign-in failed:', String(e).slice(0, 200));
    }
  });
  say(`| ${width} | ${((PEOPLE - failed) / ((performance.now() - t0) / 1000)).toFixed(1)} | ${ms(pct(took, 50))} | ${ms(pct(took, 95))} | ${failed} |`);
  bad += failed;
}
const people = users.filter((u) => u.token);

// ---- 2. the home screen ----
const browser = await launchBrowser();
const page = await (await newEnglishContext(browser)).newPage();
await page.goto(`${BASE}/app`);
await page.fill('#username', users[0].username, { timeout: 30000 });
await page.fill('#password', users[0].password);
await page.click('#kc-login');
await page.waitForSelector('.home', { timeout: 30000 });
const calls = []; // of a page load by somebody already signed in
page.on('request', (r) => { if (r.url().includes('/api/')) calls.push({ method: r.method(), path: r.url().slice(BASE.length) }); });
await page.goto(`${BASE}/app`);
await page.waitForSelector('.home', { timeout: 30000 });
await page.waitForTimeout(5000);
const atOpen = calls.length;
await page.waitForTimeout(60000);
const idle = calls.length - atOpen; // what an open home screen keeps asking for
await browser.close();
const reads = calls.slice(0, atOpen).filter((c) => c.method === 'GET').map((c) => c.path);
say(`\n### Home screen\n\nOpening it makes ${atOpen} API calls (${reads.length} reads, replayed below); left open it makes ${idle} more per minute.`);
say(`One office address may make ${OFFICE_CEILING} calls a minute: **${Math.floor(OFFICE_CEILING / Math.max(1, atOpen))} people can open the app from one office in the same minute**${idle ? `, or ${Math.floor(OFFICE_CEILING / idle)} can keep it open` : ''}.`);
console.log(calls.slice(0, atOpen).map((c) => `  ${c.method} ${c.path}`).join('\n'));

const get = async (path, token) => {
  const t = performance.now();
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${token}` } });
  await r.arrayBuffer();
  return { ok: r.status < 500 && r.status !== 429 && r.status !== 401, status: r.status, ms: performance.now() - t };
};
say(`\n| people opening it at once | calls per second | home ready p50 | p95 | slowest | failed calls |\n|--:|--:|--:|--:|--:|--:|`);
for (const width of [10, 50, 100, 200]) {
  // Three rounds, so a single slow moment does not decide the row.
  const ready = [];
  let failed = 0;
  let spent = 0;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    await Promise.all(Array.from({ length: width }, async (_, i) => {
      const t = performance.now();
      const rs = await Promise.all(reads.map((p) => get(p, people[i % people.length].token).catch(() => ({ ok: false, status: 0 }))));
      const f = rs.filter((r) => !r.ok);
      if (f.length && !failed) console.log('failed call status:', f[0].status);
      failed += f.length;
      ready.push(performance.now() - t);
    }));
    spent += performance.now() - t0;
  }
  say(`| ${width} | ${Math.round((3 * width * reads.length) / (spent / 1000))} | ${ms(pct(ready, 50))} | ${ms(pct(ready, 95))} | ${ms(Math.max(...ready))} | ${failed} |`);
  bad += failed;
}

// ---- 3. everybody joins one meeting ----
const post = async (path, token, body) => {
  const t = performance.now();
  const r = await fetch(`${BASE}/api/v1${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})), ms: performance.now() - t };
};
const m = await post('/meetings', people[0].token, { title: 'Load test' });
if (m.status >= 300) throw new Error(`meeting: ${m.status} ${JSON.stringify(m.body)}`);
await post(`/meetings/${m.body.code}/join`, people[0].token, {});
const t0 = performance.now();
const joins = await Promise.all(people.map((u) => post(`/meetings/${m.body.code}/join`, u.token, {})));
const refused = joins.filter((j) => j.status !== 200);
say(`\n### ${people.length} people join one meeting at the same moment\n\nAll answered after ${ms(performance.now() - t0)}; p50 ${ms(pct(joins.map((j) => j.ms), 50))}, p95 ${ms(pct(joins.map((j) => j.ms), 95))}; refused ${refused.length}${refused[0] ? ` (${refused[0].status} ${JSON.stringify(refused[0].body).slice(0, 120)})` : ''}.\n`);
bad += refused.length;

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, out.join('\n') + '\n');
console.log(bad ? `API LOAD: ${bad} FAILED CALLS` : 'API LOAD: NO FAILED CALLS');
process.exit(bad ? 1 : 0);
