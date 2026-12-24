// Keycloak admin helpers and the browser launcher for e2e tests (local dev stack, or the throw-away stack of .github/workflows/e2e.yml).
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

// Certificates are always checked. The local stack's Caddy root CA is trusted through NODE_EXTRA_CA_CERTS, which
// scripts/devenv.sh exports; source it before running an e2e suite.
export const BASE = process.env.E2E_BASE_URL ?? 'https://localhost:8443';
// Keycloak admin calls go to the internal direct port, never through the public domain (blocked at the edge).
// The LAN address comes before KEYCLOAK_ADMIN_URL (loopback since #106): the SSO broker test hands this URL to Keycloak
// itself, and inside its container 127.0.0.1:8180 is not Keycloak; the LAN address works from the host and the container.
export const KC = process.env.E2E_KEYCLOAK_URL ?? (process.env.LAN_IP ? `http://${process.env.LAN_IP}:8180/auth` : (process.env.KEYCLOAK_ADMIN_URL ?? 'http://127.0.0.1:8180/auth'));
const ADMIN_PASSWORD = process.env.KEYCLOAK_ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) throw new Error('KEYCLOAK_ADMIN_PASSWORD is required (source scripts/devenv.sh)');

export async function adminHeaders() {
  const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: 'admin-cli', grant_type: 'password', username: 'admin', password: ADMIN_PASSWORD }),
  });
  const tok = (await r.json()).access_token;
  return { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' };
}

/** Creates a user in the demo organization (a throw-away name and password unless given); returns the id, the credentials and a cleanup function. */
export async function createUser({ roles = ['member'], requiredActions = [], firstName = 'E2E', lastName = 'User', username = `e2e.${randomBytes(4).toString('hex')}`, password = `Pw-${randomBytes(9).toString('base64url')}` } = {}) {
  const h = await adminHeaders();
  const res = await fetch(`${KC}/admin/realms/davrabox/users`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({
      username,
      email: `${username}@davrabox.local`,
      firstName,
      lastName,
      enabled: true,
      emailVerified: true,
      attributes: { org_slug: ['demo'] },
      requiredActions,
      credentials: [{ type: 'password', value: password, temporary: false }],
    }),
  });
  if (res.status !== 201) throw new Error(`user creation failed: ${res.status}`);
  const id = res.headers.get('location').split('/').pop();
  const reps = [];
  for (const r of roles) reps.push(await (await fetch(`${KC}/admin/realms/davrabox/roles/${r}`, { headers: h })).json());
  await fetch(`${KC}/admin/realms/davrabox/users/${id}/role-mappings/realm`, { method: 'POST', headers: h, body: JSON.stringify(reps) });
  return {
    id,
    username,
    password,
    cleanup: async () => void (await fetch(`${KC}/admin/realms/davrabox/users/${id}`, { method: 'DELETE', headers: h })),
  };
}

/**
 * Launches the suite's browser: Chromium in CI (E2E_BROWSER=chromium), Edge locally; CHROMIUM_PATH picks an executable. Fake camera
 * and microphone; `extraArgs` adds switches, such as --use-file-for-fake-video-capture=<file.y4m> for a chosen camera picture.
 */
export async function launchBrowser(extraArgs = []) {
  const which = process.env.E2E_BROWSER ?? (process.env.CI ? 'chromium' : 'msedge');
  const target = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : which === 'chromium' ? {} : { channel: which };
  return chromium.launch({
    ...target,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', ...extraArgs],
  });
}

/**
 * A browser context whose app pages start in English. Since #298 the app opens in Uzbek for every new visitor and ignores
 * the browser locale, so `locale: 'en-US'` alone no longer picks English: this saves the language choice the way the
 * language menu does. Only when nothing is saved yet, so a suite that switches language keeps its own choice.
 */
export async function newEnglishContext(browser, options = {}) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', ...options });
  await ctx.addInitScript(() => {
    try {
      if (!localStorage.getItem('lang')) localStorage.setItem('lang', 'en');
    } catch {
      /* storage unavailable (about:blank) */
    }
  });
  return ctx;
}

/** Opens the join form of the signed-in home screen from its tile (it opens by itself for a join link or a wrong passcode). */
export async function openJoin(page) {
  await page.getByTestId('open-join').waitFor({ timeout: 20000 });
  if ((await page.locator('[data-testid=join-form]').count()) === 0) await page.getByTestId('open-join').click();
}

/**
 * Creates a meeting through the API as the person signed in on `page`, for what the dialog no longer offers: a plain meeting
 * (`e2ee: false`, where files can be sent) or one whose key is in the link (`e2ee: true`). The list is reloaded afterwards.
 */
export async function createByApi(page, body) {
  const signed = page.waitForRequest((r) => /\/api\/v1\//.test(r.url()) && !!r.headers().authorization, { timeout: 30000 });
  await page.reload();
  const authorization = (await signed).headers().authorization;
  const r = await page.evaluate(
    async ([auth, b]) => {
      const res = await fetch('/api/v1/meetings', { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: res.status, text: await res.text() };
    },
    [authorization, body],
  );
  if (r.status !== 201) throw new Error(`meeting not created: ${r.status} ${r.text.slice(0, 200)}`);
  await page.reload();
  await page.waitForSelector('.home', { timeout: 30000 });
  return JSON.parse(r.text);
}
