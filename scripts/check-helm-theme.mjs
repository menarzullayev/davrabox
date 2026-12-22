// Checks a rendered Helm chart (helm template … > rendered.yaml) against the Keycloak theme folder that
// `pnpm --filter "./packages/design-tokens" sync` writes (content-hashed css/js included) and docker compose bind-mounts:
// every file must reach the pod (ConfigMap key + volume item) with the same bytes, and nothing else may be mounted.
//   node scripts/check-helm-theme.mjs rendered.yaml
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const THEME = join('deploy', 'helm', 'davrabox', 'files', 'keycloak-theme');
const CONFIGMAP = { login: 'keycloak-theme', email: 'keycloak-email-theme' };
const BINARY = /\.(ico|png|jpe?g|gif|webp|woff2?)$/;

function walk(dir) {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
}

/** The theme files of one folder (login or email) as { path inside the folder: Buffer }. */
export function themeFiles(root, dir) {
  const base = join(root, THEME, dir);
  return Object.fromEntries(walk(base).map((f) => [relative(base, f).split(sep).join('/'), readFileSync(f)]));
}

/** The ConfigMap `name`'s data and binaryData from rendered YAML (literal blocks and one-line base64 values only). */
export function configMapData(rendered, name) {
  const doc = rendered.split(/^---$/m).find((d) => /^kind: ConfigMap$/m.test(d) && new RegExp(`^  name: ${name}$`, 'm').test(d));
  if (!doc) return null;
  const lines = doc.replace(/\r\n/g, '\n').split('\n');
  const data = {};
  const binary = {};
  let section = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l)) {
      section = l === 'data:' ? data : l === 'binaryData:' ? binary : null;
      continue;
    }
    if (!section) continue;
    const m = /^ {2}([-._a-zA-Z0-9]+): ?(.*)$/.exec(l);
    if (!m) continue;
    if (m[2] === '|' || m[2] === '|-') {
      const body = [];
      while (i + 1 < lines.length && (lines[i + 1].startsWith('    ') || lines[i + 1].trim() === '')) body.push(lines[++i].slice(4));
      section[m[1]] = body.join('\n');
    } else {
      section[m[1]] = m[2];
    }
  }
  return { data, binary };
}

/** Volume items (key → path) of the pod volume that mounts ConfigMap `name`. */
export function volumeItems(rendered, name) {
  const at = rendered.search(new RegExp(`^ +name: ${name}\\n +items:`, 'm'));
  if (at < 0) return null;
  const items = {};
  const block = rendered.slice(at).split('\n').slice(2);
  for (const l of block) {
    const m = /^ +- \{ key: ([^,]+), path: ([^ }]+) \}$/.exec(l);
    if (!m) break;
    items[m[1]] = m[2];
  }
  return items;
}

const norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '');

/** Problems found (empty when the rendered chart mounts exactly the theme folder). */
export function checkHelmTheme(rendered, root) {
  const problems = [];
  for (const [dir, name] of Object.entries(CONFIGMAP)) {
    const files = themeFiles(root, dir);
    const cm = configMapData(rendered, name);
    const items = volumeItems(rendered, name);
    if (!cm || !items) {
      problems.push(`${name}: ConfigMap or its volume items not found in the rendered chart`);
      continue;
    }
    const mounted = new Set(Object.values(items));
    for (const [path, bytes] of Object.entries(files)) {
      const key = path.replace(/\//g, '__');
      if (items[key] !== path) problems.push(`${name}: ${dir}/${path} is not mounted (volume item ${key})`);
      if (BINARY.test(path)) {
        if (cm.binary[key] !== bytes.toString('base64')) problems.push(`${name}: binaryData ${key} differs from ${dir}/${path}`);
      } else if (cm.data[key] === undefined || norm(cm.data[key]) !== norm(bytes.toString('utf8'))) {
        problems.push(`${name}: data ${key} differs from ${dir}/${path}`);
      }
      mounted.delete(path);
    }
    for (const extra of mounted) problems.push(`${name}: mounts ${extra}, which is not in ${THEME}/${dir}`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const problems = checkHelmTheme(readFileSync(process.argv[2], 'utf8'), root);
  if (problems.length) {
    console.error(`Helm Keycloak theme is out of sync with ${THEME}:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log('Helm Keycloak theme ConfigMaps match the theme files');
}
