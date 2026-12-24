// TEMPORARY: pictures of Keycloak's pages with the new version.
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
import { createUser } from './kc.mjs';
const U = await createUser();
const B = process.env.E2E_BASE_URL, OUT = process.env.OUT, PW = U.password;
const b = await chromium.launch();
const log = [];
const auth = (lang, extra = '') => `${B}/auth/realms/davrabox/protocol/openid-connect/auth?client_id=davrabox-web&response_type=code&scope=openid&redirect_uri=${encodeURIComponent(B + '/app')}&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&ui_locales=${lang}${extra}`;
const shot = async (p, n) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${n}.png` }); log.push(`${n} ${p.url().split('?')[0]} overflow=${await p.evaluate(() => `${document.documentElement.scrollWidth - innerWidth}/${document.documentElement.scrollHeight - innerHeight}`)}`); };
const step = async (n, f) => { try { await f(); } catch (e) { log.push(`FAIL ${n} ${String(e.message).split('\n')[0]}`); } };
for (const [vn, w, h] of [['pc', 1366, 768], ['tel', 375, 740]])
  for (const theme of ['light', 'dark']) {
    const cx = await b.newContext({ viewport: { width: w, height: h }, ignoreHTTPSErrors: true, colorScheme: theme });
    await cx.addInitScript((t) => { try { localStorage.setItem('theme', t); } catch {} }, theme);
    await cx.route(/google\.com|microsoftonline/, (r) => { log.push(`IDP ${r.request().url().split('?')[0]}`); return r.fulfill({ body: 'idp' }); });
    const p = await cx.newPage();
    p.on('console', (m) => m.type() === 'error' && log.push(`CONSOLE ${vn} ${m.text().slice(0, 200)}`));
    const v = `${vn}-${theme}`;
    const lang = theme === 'light' ? 'uz' : 'ru';
    await step(v, async () => {
      await p.goto(auth(lang)); await shot(p, `${v}-1login`);
      if (v === 'pc-light') writeFileSync(`${OUT}/login.html`, await p.content());
      await p.click('a[href*=reset-credentials]'); await shot(p, `${v}-2reset`);
      await p.goto(auth(lang)); await p.fill('#username', U.username); await p.fill('#password', 'wrong-one'); await p.click('#kc-login'); await shot(p, `${v}-3wrong`);
      await p.goto(auth(lang, '&kc_action=idp_link:google')); await p.fill('#username', U.username); await p.fill('#password', PW); await p.click('#kc-login'); await p.waitForSelector('#kc-continue'); await shot(p, `${v}-4link`);
      await p.click('#kc-continue'); await p.waitForTimeout(800); log.push(`AFTER LINK ${p.url().split('?')[0]}`);
      await p.goto(auth(lang, '&kc_action=CONFIGURE_TOTP')); await shot(p, `${v}-5totp`);
      await p.goto(auth(lang, '&kc_action=UPDATE_PASSWORD')); await shot(p, `${v}-6password`);
      await p.goto(auth(lang, '&kc_action=webauthn-register-passwordless')); await shot(p, `${v}-7passkey`);
      await p.goto(`${B}/auth/realms/davrabox/protocol/openid-connect/logout?ui_locales=${lang}`); await shot(p, `${v}-8logout`);
      await p.goto(`${B}/auth/realms/davrabox/protocol/openid-connect/auth?client_id=nope&ui_locales=${lang}`); await shot(p, `${v}-9error`);
    });
    await cx.close();
  }
await b.close();
writeFileSync(`${OUT}/log.txt`, log.join('\n'));
console.log(log.join('\n'));
