// External synthetic check of the public site (docs/monitoring.md), run by .github/workflows/synthetic.yml every 10 minutes
// from GitHub's machines, i.e. from OUTSIDE the server: it also notices when the whole host, the tunnel or DNS is down.
//
//   node scripts/synthetic-check.mjs https://sammeet.uz         (SYNTHETIC_PROBE_TOKEN optional: adds the check-in probe)
//
// Prints one line per check and writes a short Uzbek summary to $SUMMARY_FILE (for the Telegram message). Exit 1 = a check failed.
// Every check is tried twice (10 s apart) so that one lost packet does not page anybody.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** @typedef {{ name: string, label: string, path: string, expect: (r: Response, body: string) => string | null, headers?: Record<string, string> }} Check */

/** @returns {Check[]} */
export function checks(token) {
  const list = [
    { name: 'landing', label: 'Bosh sahifa', path: '/', expect: (r, b) => (r.status !== 200 ? `HTTP ${r.status}` : /SamMeet/i.test(b) ? null : "sahifada 'SamMeet' yo‘q") },
    { name: 'app', label: 'Ilova (/app)', path: '/app', expect: (r, b) => (r.status !== 200 ? `HTTP ${r.status}` : /<div id="root"|<script/i.test(b) ? null : 'ilova sahifasi emas') },
    { name: 'api', label: 'API (healthz)', path: '/api/healthz', expect: (r, b) => (r.status !== 200 ? `HTTP ${r.status}` : /"ok"/.test(b) ? null : 'kutilmagan javob') },
    {
      name: 'ready',
      label: "API bog‘lanishlari (readyz: baza, LiveKit)",
      path: '/api/readyz',
      expect: (r, b) => {
        if (r.status !== 200) return `HTTP ${r.status}${short(b)}`;
        return null;
      },
    },
    {
      name: 'keycloak',
      label: 'Kirish (Keycloak OIDC)',
      path: '/auth/realms/davrabox/.well-known/openid-configuration',
      expect: (r, b) => {
        if (r.status !== 200) return `HTTP ${r.status}`;
        try {
          return JSON.parse(b).issuer ? null : "issuer yo‘q";
        } catch {
          return 'JSON emas';
        }
      },
    },
  ];
  if (token) {
    list.push({
      name: 'checkin',
      label: 'Davomatdan o‘tish (sintetik: baza + yuz xizmati)',
      path: '/api/health/checkin',
      headers: { Authorization: `Bearer ${token}` },
      expect: (r, b) => (r.status === 200 ? null : r.status === 404 ? 'probe yoqilmagan yoki token noto‘g‘ri (404)' : `HTTP ${r.status}${short(b)}`),
    });
  }
  return list;
}

/** Only the probe's booleans are echoed, never a body we do not know. */
function short(body) {
  try {
    const j = JSON.parse(body);
    const keys = ['db', 'face', 'faceState', 'storage', 'postgres', 'livekit', 'redis'].filter((k) => k in j);
    return keys.length ? ` (${keys.map((k) => `${k}=${j[k]}`).join(', ')})` : '';
  } catch {
    return '';
  }
}

async function once(base, c, timeoutMs) {
  const t = Date.now();
  try {
    const r = await fetch(new URL(c.path, base), { headers: { 'User-Agent': 'sammeet-synthetic/1', ...(c.headers ?? {}) }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    const body = await r.text();
    return { error: c.expect(r, body), ms: Date.now() - t };
  } catch (e) {
    return { error: e?.name === 'TimeoutError' ? `${timeoutMs / 1000} s ichida javob yo‘q` : 'ulanib bo‘lmadi', ms: Date.now() - t };
  }
}

export async function runChecks(base, { token, attempts = 2, retryDelayMs = 10_000, timeoutMs = 20_000 } = {}) {
  const results = [];
  for (const c of checks(token)) {
    let r = await once(base, c, timeoutMs);
    for (let i = 1; i < attempts && r.error; i++) {
      await new Promise((res) => setTimeout(res, retryDelayMs));
      r = await once(base, c, timeoutMs);
    }
    results.push({ name: c.name, label: c.label, ok: !r.error, error: r.error, ms: r.ms });
  }
  return results;
}

export function summary(results) {
  const bad = results.filter((r) => !r.ok);
  if (!bad.length) return `Hammasi ishlayapti (${results.length} tekshiruv).`;
  return bad.map((r) => `• ${r.label}: ${r.error}`).join('\n');
}

async function main() {
  const base = process.argv[2];
  if (!base) {
    console.error('usage: node scripts/synthetic-check.mjs https://host');
    process.exit(2);
  }
  const results = await runChecks(base, { token: process.env.SYNTHETIC_PROBE_TOKEN || undefined });
  for (const r of results) console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name.padEnd(9)} ${String(r.ms).padStart(6)} ms${r.ok ? '' : `  ${r.error}`}`);
  if (process.env.SUMMARY_FILE) writeFileSync(process.env.SUMMARY_FILE, summary(results));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
