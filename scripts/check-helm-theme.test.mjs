import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkHelmTheme, themeFiles } from './check-helm-theme.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BINARY = /\.(ico|png|jpe?g|gif|webp|woff2?)$/;

/** What `helm template` makes of templates/_helpers.tpl dvr.themeData / dvr.themeItems, written out by hand. */
function render(files = { login: themeFiles(root, 'login'), email: themeFiles(root, 'email') }) {
  const docs = [];
  const pod = [];
  for (const [dir, name] of [['login', 'keycloak-theme'], ['email', 'keycloak-email-theme']]) {
    const data = [];
    const bin = [];
    const items = [];
    for (const [path, bytes] of Object.entries(files[dir])) {
      const key = path.replace(/\//g, '__');
      if (BINARY.test(path)) bin.push(`  ${key}: ${bytes.toString('base64')}`);
      else data.push(`  ${key}: |`, ...bytes.toString('utf8').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((l) => `    ${l}`));
      items.push(`              - { key: ${key}, path: ${path} }`);
    }
    docs.push(['apiVersion: v1', 'kind: ConfigMap', 'metadata:', `  name: ${name}`, 'data:', ...data, 'binaryData:', ...bin].join('\n'));
    pod.push(`        - name: x\n          configMap:\n            name: ${name}\n            items:\n${items.join('\n')}`);
  }
  return `${docs.join('\n---\n')}\n---\nkind: Deployment\n      volumes:\n${pod.join('\n')}\n`;
}

describe('check-helm-theme', () => {
  it('passes when the chart mounts exactly the theme folder', () => {
    expect(checkHelmTheme(render(), root)).toEqual([]);
  });

  it('fails when a content-hashed file is missing from the chart (the old hand-written list)', () => {
    const login = { ...themeFiles(root, 'login') };
    const hashed = Object.keys(login).find((p) => /\.[0-9a-f]{10}\.css$/.test(p));
    expect(hashed).toBeTruthy();
    delete login[hashed];
    const problems = checkHelmTheme(render({ login, email: themeFiles(root, 'email') }), root);
    expect(problems.join('\n')).toContain(hashed);
  });

  it('fails when a file differs or a stale file is mounted', () => {
    const login = { ...themeFiles(root, 'login'), 'resources/js/davrabox.0000000000.js': Buffer.from('old') };
    login['theme.properties'] = Buffer.from('parent=keycloak.v2\n');
    const problems = checkHelmTheme(render({ login, email: themeFiles(root, 'email') }), root).join('\n');
    expect(problems).toContain('theme.properties');
    expect(problems).toContain('davrabox.0000000000.js');
  });

  it('the chart template lists no theme file by hand', () => {
    const tpl = readFileSync(join(root, 'deploy/helm/davrabox/templates/keycloak.yaml'), 'utf8');
    expect(tpl).not.toMatch(/files\/keycloak-theme\//);
    expect(tpl).toContain('dvr.themeData" (list $ "login")');
    expect(tpl).toContain('dvr.themeItems" (list $ "login")');
    expect(tpl).toContain('dvr.themeData" (list $ "email")');
    expect(tpl).toContain('dvr.themeItems" (list $ "email")');
  });
});
