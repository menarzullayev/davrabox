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
    for (const name of ['api', 'web']) {
      const s = service(name);
      expect(s, name).toMatch(/read_only: true/);
      expect(s, name).toMatch(/cap_drop: \[ALL\]/);
      expect(s, name).toMatch(/no-new-privileges:true/);
    }
  });

  it('databases, object storage, antivirus and redis publish no port; the identity provider only on loopback', () => {
    for (const name of ['postgres', 'minio', 'clamav', 'redis']) expect(service(name), name).not.toMatch(/ports:/);
    const kc = service('keycloak');
    const published = [...kc.matchAll(/- "([^"]+)"/g)].map((m) => m[1]).filter((p) => /^\d|^127\./.test(p));
    expect(published.length).toBeGreaterThan(0);
    for (const p of published) expect(p.startsWith('127.0.0.1:')).toBe(true);
  });
});
