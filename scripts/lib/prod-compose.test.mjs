import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const compose = readFileSync(new URL('../../deploy/prod/docker-compose.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** The text of one top-level service (two-space indented key) up to the next one; enough for these checks without a YAML parser. */
function service(name) {
  const lines = compose.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start < 0) throw new Error(`service ${name} not found`);
  let end = start + 1;
  while (end < lines.length && !/^ {2}[a-z][\w-]*:\s*$/.test(lines[end]) && !/^[a-z]/.test(lines[end])) end++;
  // Comments are not configuration.
  return lines.slice(start, end).filter((l) => !/^\s*#/.test(l)).join('\n');
}

describe('production compose: least privilege', () => {
  it('the running API holds only the application database role, never the owner role', () => {
    const api = service('api');
    expect(api).toMatch(/DATABASE_URL: postgres:\/\/davra_app:/);
    expect(api).not.toMatch(/MIGRATE_DATABASE_URL/);
    expect(api).not.toMatch(/davra_admin/);
    expect(api).not.toMatch(/POSTGRES_PASSWORD/);
  });

  it('the owner role stays available to the one-shot migrate job (migrations, delete-org.sh)', () => {
    expect(service('migrate')).toMatch(/MIGRATE_DATABASE_URL: postgres:\/\/davra_admin:/);
  });

  it('keycloak connects as its own role that owns only the keycloak database, never as the owner', () => {
    const kc = service('keycloak');
    expect(kc).toMatch(/KC_DB_USERNAME: davra_keycloak/);
    expect(kc).toMatch(/KC_DB_PASSWORD: \$\{KEYCLOAK_DB_PASSWORD:\?/);
    expect(kc).not.toMatch(/davra_admin/);
    expect(kc).not.toMatch(/POSTGRES_PASSWORD/);
  });

  it('only postgres (creates the roles) and migrate (owner role) receive the owner credentials', () => {
    const names = [...compose.matchAll(/^ {2}([a-z][\w-]*):\s*$/gm)].map((m) => m[1]).filter((n) => !['postgres', 'migrate'].includes(n));
    expect(names).toContain('keycloak');
    for (const name of names) {
      expect(service(name), name).not.toMatch(/davra_admin|POSTGRES_PASSWORD/);
    }
    expect(service('postgres')).toMatch(/KEYCLOAK_DB_PASSWORD: \$\{KEYCLOAK_DB_PASSWORD:\?/);
  });

  it('the internet-facing containers keep their hardening', () => {
    for (const name of ['api', 'web', 'face']) {
      const s = service(name);
      expect(s, name).toMatch(/read_only: true/);
      expect(s, name).toMatch(/cap_drop: \[ALL\]/);
      expect(s, name).toMatch(/no-new-privileges:true/);
    }
  });

  it('databases, object storage, antivirus and redis publish no port; the identity provider only on loopback', () => {
    for (const name of ['postgres', 'minio', 'clamav', 'redis', 'face']) expect(service(name), name).not.toMatch(/ports:/);
    const kc = service('keycloak');
    const published = [...kc.matchAll(/- "([^"]+)"/g)].map((m) => m[1]).filter((p) => /^\d|^127\./.test(p));
    expect(published.length).toBeGreaterThan(0);
    for (const p of published) expect(p.startsWith('127.0.0.1:')).toBe(true);
  });

  it('postgres, redis and minio are only on the internal data network; redis needs a password', () => {
    for (const name of ['postgres', 'redis', 'minio']) expect(service(name), name).toMatch(/networks: \[data\]/);
    // The antivirus downloads its definitions: a way out of its own, shared with nobody, and no published port.
    expect(service('clamav')).toMatch(/networks: \[data, egress\]/);
    expect(service('clamav')).not.toMatch(/ports:/);
    expect(compose.match(/networks:.*egress/g)).toHaveLength(1);
    for (const name of ['api', 'migrate', 'keycloak', 'livekit']) expect(service(name), name).toMatch(/networks: \[default, data\]/);
    for (const name of ['caddy', 'web']) expect(service(name), name).not.toMatch(/networks:/);
    expect(compose).toMatch(/^networks:\n {2}data:\n {4}internal: true\n {2}egress: \{\}/m);
    expect(service('redis')).toMatch(/--requirepass/);
    expect(service('redis')).toMatch(/REDIS_PASSWORD: \$\{REDIS_PASSWORD:\?/);
    expect(service('api')).toMatch(/REDIS_URL: redis:\/\/:\$\{REDIS_PASSWORD:\?[^}]*\}@redis:6379/);
    expect(service('livekit')).toMatch(/REDIS_PASSWORD: \$\{REDIS_PASSWORD:\?/);
  });

  it('the face service is internal-only, token-protected, memory-limited, and the api reaches it with the same token', () => {
    const face = service('face');
    expect(face).toMatch(/networks: \[data\]/);
    expect(face).toMatch(/FACE_SERVICE_TOKEN: \$\{FACE_SERVICE_TOKEN:\?/);
    expect(face).toMatch(/mem_limit: \d+m/);
    expect(face).toMatch(/image: ghcr\.io\/\S+\/davrabox-face:\$\{DAVRA_TAG:\?/);
    expect(face).not.toMatch(/DATABASE_URL|S3_|REDIS|KEYCLOAK|LIVEKIT/);
    const api = service('api');
    expect(api).toMatch(/FACE_SERVICE_URL: http:\/\/face:8080/);
    expect(api).toMatch(/FACE_SERVICE_TOKEN: \$\{FACE_SERVICE_TOKEN:\?/);
  });

  it('third-party images are pinned by digest', () => {
    for (const name of ['caddy', 'keycloak', 'postgres', 'livekit', 'redis', 'minio', 'clamav']) expect(service(name), name).toMatch(/image: \S+@sha256:[0-9a-f]{64}/);
  });
});

describe('production Caddyfile: http:// goes to https', () => {
  const caddy = readFileSync(new URL('../../deploy/prod/Caddyfile', import.meta.url), 'utf8');
  it('before anything is served, by either header Cloudflare sends (without it the sign-in cannot work: no crypto on http)', () => {
    const site = caddy.slice(caddy.indexOf('{$SITE_ADDRESS}'));
    const at = site.indexOf('redir @plain https://{$PUBLIC_HOST}{uri} 308');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(site.indexOf('handle '));
    expect(site).toMatch(/@plain header X-Forwarded-Proto http\n/);
    expect(site).toContain('redir @plain_cf https://{$PUBLIC_HOST}{uri} 308');
  });
});

describe('production Caddyfile: the identity provider', () => {
  const caddy = readFileSync(new URL('../../deploy/prod/Caddyfile', import.meta.url), 'utf8');
  const start = caddy.indexOf('handle /auth/* {');
  const block = caddy.slice(start, caddy.indexOf('# LiveKit signalling', start));
  it('publishes the product realm and static files only, everything else is 404', () => {
    expect(start).toBeGreaterThan(0);
    expect(block).toMatch(/@kc_public path \/auth\/realms\/davrabox \/auth\/realms\/davrabox\/\* \/auth\/resources\/\*\s/);
    expect(block).toMatch(/route \{\s+respond @kc_odd 404\s+reverse_proxy @kc_public keycloak:8080 \{[^}]+\}\s+respond 404\s+\}/);
    expect(caddy.match(/keycloak:8080/g)).toHaveLength(1);
  });
  it('refuses paths the proxy and the identity provider may read differently', () => {
    const odd = new RegExp(block.match(/@kc_odd vars_regexp \{http\.request\.orig_uri\.path\} `([^`]+)`/)[1]);
    for (const p of ['/auth/realms/x;y=1/a', '/auth/realms/davrabox/../x', '/auth/realms/davrabox\\x', '/auth//realms/x', '/auth/realms/%2e']) expect(odd.test(p)).toBe(true);
    for (const p of ['/auth/realms/davrabox/protocol/openid-connect/auth', '/auth/realms/davrabox/broker/google/endpoint', '/auth/resources/a1b2c/login/davrabox/css/login.css']) expect(odd.test(p)).toBe(false);
  });
});
