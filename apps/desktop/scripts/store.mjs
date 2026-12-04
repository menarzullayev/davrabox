// Microsoft Store package (MSIX/AppX) for the free individual developer account (owner decision 135). The Store signs the
// package itself, so it is built unsigned. The package identity comes from Partner Center (Product management, Product
// identity) and is passed in, never guessed:
//   STORE_IDENTITY_NAME     Package/Identity/Name, e.g. 12345Publisher.DavraBox
//   STORE_PUBLISHER         Package/Identity/Publisher, e.g. CN=ABCDEF12-3456-...
//   STORE_PUBLISHER_NAME    Package/Properties/PublisherDisplayName
// Without them a validation package is built with placeholder identity and the file name says so; it cannot be uploaded.
// Usage (Windows only): node scripts/store.mjs
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';

if (process.platform !== 'win32') throw new Error('the Store package is built on Windows only');
const id = process.env.STORE_IDENTITY_NAME?.trim();
const publisher = process.env.STORE_PUBLISHER?.trim();
const publisherName = process.env.STORE_PUBLISHER_NAME?.trim();
const given = [id, publisher, publisherName].filter(Boolean).length;
if (given !== 0 && given !== 3) throw new Error('set all of STORE_IDENTITY_NAME, STORE_PUBLISHER and STORE_PUBLISHER_NAME, or none');
if (publisher && !/^CN=/.test(publisher)) throw new Error('STORE_PUBLISHER must be the CN=... value from Partner Center');
const real = given === 3;

const summary = (text) => {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
};

const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
for (const k of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD']) delete env[k];
const overrides = real
  ? [`-c.appx.identityName=${id}`, `-c.appx.publisher=${publisher}`, `-c.appx.publisherDisplayName=${publisherName}`, '-c.artifactName=${productName}-${version}-store-${arch}.${ext}']
  : ['-c.appx.identityName=DavraBox.Placeholder', '-c.appx.publisher=CN=DavraBoxPlaceholder', '-c.appx.publisherDisplayName=DavraBox', '-c.artifactName=${productName}-${version}-store-PLACEHOLDER-${arch}.${ext}'];

const require = createRequire(import.meta.url);
const cli = require.resolve('electron-builder/cli.js');
const r = spawnSync(process.execPath, [cli, '--win', 'appx', '--publish', 'never', ...overrides], { stdio: 'inherit', env });
if (r.status !== 0) {
  summary(`### Microsoft Store package: FAILED\nelectron-builder exited with ${r.status ?? 'a signal'}.`);
  process.exit(r.status ?? 1);
}
summary(
  real
    ? '### Microsoft Store package: built for upload (unsigned; the Store signs it)'
    : '### Microsoft Store package: PLACEHOLDER identity (validation only). Set STORE_IDENTITY_NAME, STORE_PUBLISHER and STORE_PUBLISHER_NAME from Partner Center to build the uploadable package.',
);
