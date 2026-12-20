import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');

async function loadConfig(appUrl?: string) {
  vi.resetModules();
  if (appUrl === undefined) vi.stubEnv('DAVRA_APP_URL', '');
  else vi.stubEnv('DAVRA_APP_URL', appUrl);
  return (await import('../capacitor.config')).default;
}

afterEach(() => vi.unstubAllEnvs());

describe('capacitor.config.ts', () => {
  it('uses the agreed app id and loads the hosted client over https', async () => {
    const c = await loadConfig();
    expect(c.appId).toBe('uz.davrabox.app');
    expect(c.server?.url).toBe('https://sammeet.uz/app');
  });

  it('keeps cleartext traffic and mixed content off', async () => {
    const c = await loadConfig();
    expect(c.server?.cleartext).toBe(false);
    expect(c.android?.allowMixedContent).toBe(false);
    expect(c.android?.webContentsDebuggingEnabled).toBe(false);
  });

  it('limits navigation to the app host and nothing else', async () => {
    const c = await loadConfig();
    expect(c.server?.allowNavigation).toEqual(['sammeet.uz']);
    const custom = await loadConfig('https://meet.example.org/app');
    expect(custom.server?.url).toBe('https://meet.example.org/app');
    expect(custom.server?.allowNavigation).toEqual(['meet.example.org']);
  });

  it.each(['http://meet.example.org/app', 'ftp://meet.example.org/', 'https://user:pw@meet.example.org/app', 'not a url'])(
    'refuses DAVRA_APP_URL=%s',
    async (bad) => {
      await expect(loadConfig(bad)).rejects.toThrow();
    },
  );
});

describe('AndroidManifest.xml', () => {
  const manifest = read('android', 'app', 'src', 'main', 'AndroidManifest.xml');
  const permissions = [...manifest.matchAll(/<uses-permission\s+android:name="([^"]+)"/g)].map((m) => m[1]).sort();

  it('declares only the permissions a call and the attendance check-in need', () => {
    expect(permissions).toEqual(
      [
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.ACCESS_FINE_LOCATION',
        'android.permission.ACCESS_NETWORK_STATE',
        'android.permission.CAMERA',
        'android.permission.INTERNET',
        'android.permission.MODIFY_AUDIO_SETTINGS',
        'android.permission.RECORD_AUDIO',
        // An ongoing call in the background (decision 123): the service types and its notification, nothing else.
        'android.permission.FOREGROUND_SERVICE',
        'android.permission.FOREGROUND_SERVICE_CAMERA',
        'android.permission.FOREGROUND_SERVICE_MICROPHONE',
        'android.permission.POST_NOTIFICATIONS',
        // Saving to Downloads: Android 8-9 only; Android 10+ uses MediaStore without a permission.
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ].sort(),
    );
    expect(manifest).toMatch(/WRITE_EXTERNAL_STORAGE"\s+android:maxSdkVersion="28"/);
    expect(manifest).not.toMatch(/READ_EXTERNAL|BACKGROUND_LOCATION|CONTACTS|READ_MEDIA|MANAGE_EXTERNAL/);
  });

  it('forbids cleartext traffic and backups', () => {
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    expect(manifest).toContain('android:allowBackup="false"');
  });

  it('has an auto-verified https App Links filter for /app on the configured host', () => {
    const filter = /<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/.exec(manifest)?.[1] ?? '';
    expect(filter).toContain('android.intent.action.VIEW');
    expect(filter).toContain('android.intent.category.BROWSABLE');
    expect(filter).toContain('android.intent.category.DEFAULT');
    expect(filter).toContain('android:scheme="https"');
    expect(filter).toContain('android:host="${davraHost}"');
    expect(filter).toContain('android:pathPrefix="/app"');
    expect(filter).toContain('android:pathPrefix="/j/"');
    expect(filter).not.toContain('android:scheme="http"');
  });

  it('does not export anything besides the launcher activity', () => {
    expect(manifest.match(/android:exported="true"/g)).toHaveLength(1);
  });

  it('declares the call service as private, of types microphone and camera only (decision 123)', () => {
    const service = /<service([\s\S]*?)\/>/.exec(manifest)?.[1] ?? '';
    expect(service).toContain('android:name=".CallForegroundService"');
    expect(service).toContain('android:exported="false"');
    expect(service).toMatch(/android:foregroundServiceType="(microphone\|camera|camera\|microphone)"/);
    expect(manifest.match(/<service\b/g)).toHaveLength(1);
  });
});

describe('Gradle project', () => {
  const app = read('android', 'app', 'build.gradle');
  const vars = read('android', 'variables.gradle');
  const docs = readFileSync(join(repo, 'docs', 'android.md'), 'utf8');

  it('uses the agreed application id and feeds the host placeholder from DAVRA_APP_URL', () => {
    expect(app).toContain('applicationId "uz.davrabox.app"');
    expect(app).toContain("System.getenv('DAVRA_APP_URL')");
    expect(app).toContain('manifestPlaceholders = [davraHost: davraUri.host]');
  });

  it('documents the SDK levels it builds with', () => {
    const min = /minSdkVersion = (\d+)/.exec(vars)?.[1];
    const target = /targetSdkVersion = (\d+)/.exec(vars)?.[1];
    expect(min).toBeDefined();
    expect(target).toBeDefined();
    expect(docs).toContain(`minSdk ${min}`);
    expect(docs).toContain(`targetSdk ${target}`);
  });

  it('pins Capacitor to exact versions that match each other', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    const versions = [pkg.dependencies['@capacitor/android'], pkg.dependencies['@capacitor/core'], pkg.devDependencies['@capacitor/cli']];
    for (const v of versions) expect(v).toMatch(/^\d+\.\d+\.\d+$/);
    expect(new Set(versions).size).toBe(1);
  });

  it('keeps signing material out of the tree', () => {
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules') continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(jks|keystore|p12|pfx|pem|key)$/i.test(name) || name === 'keystore.properties') bad.push(p);
      }
    };
    walk(join(root, 'android'));
    expect(bad).toEqual([]);
    expect(app).not.toMatch(/storePassword\s+['"]/);
    expect(existsSync(join(root, 'android', 'app', 'src', 'main', 'java', 'uz', 'davrabox', 'app', 'MainActivity.java'))).toBe(true);
  });
});

describe('native plugins the web client uses', () => {
  const java = (f: string) => read('android', 'app', 'src', 'main', 'java', 'uz', 'davrabox', 'app', f);
  it('registers ThemeBars and PowerSave before the bridge starts', () => {
    const main = java('MainActivity.java');
    const created = main.indexOf('super.onCreate(savedInstanceState)');
    for (const p of ['ThemeBarsPlugin', 'PowerSavePlugin', 'CallServicePlugin', 'FileSavePlugin', 'LocationCheckPlugin']) {
      const at = main.indexOf(`registerPlugin(${p}.class)`);
      expect(at, p).toBeGreaterThan(-1);
      expect(at, p).toBeLessThan(created);
    }
  });
  it('PowerSave only reports the battery saver state (one boolean, no input from the page)', () => {
    const src = java('PowerSavePlugin.java');
    expect(src).toContain('@CapacitorPlugin(name = "PowerSave")');
    expect(src).toContain('isPowerSaveMode()');
    expect(src).toContain('ACTION_POWER_SAVE_MODE_CHANGED');
    expect(src).not.toMatch(/call\.get(String|Int|Boolean|Object|Array)/);
  });
  it('CallService reads nothing from the page and keeps alive only what the person already allowed', () => {
    const plugin = java('CallServicePlugin.java');
    expect(plugin).toContain('@CapacitorPlugin(name = "CallService")');
    expect(plugin).not.toMatch(/call\.get(String|Int|Boolean|Object|Array|Data)/);
    const service = java('CallForegroundService.java');
    expect(service).toContain('FOREGROUND_SERVICE_TYPE_MICROPHONE');
    expect(service).toContain('FOREGROUND_SERVICE_TYPE_CAMERA');
    expect(service).toMatch(/if \(grantedTypes\(c\) == 0\) return;/); // never asks Android to start without a granted permission
    expect(service).toContain('setOngoing(true)'); // the person always sees that the call is running
  });
  it('LocationCheck reads one foreground position, reports mock providers and takes nothing from the page', () => {
    const src = java('LocationCheckPlugin.java');
    expect(src).toContain('@CapacitorPlugin(');
    expect(src).toContain('name = "LocationCheck"');
    expect(src).toContain('isMock()');
    expect(src).toContain('isFromMockProvider()');
    expect(src).toContain('requestSingleUpdate'); // one reading, no continuous tracking
    expect(src).not.toMatch(/call\.get(String|Int|Boolean|Object|Array|Data)/);
    expect(src).not.toMatch(/BACKGROUND_LOCATION/);
  });
  it('ThemeBars accepts a style only to look it up in the generated table', () => {
    const src = java('ThemeBarsPlugin.java');
    expect(src).toContain('// <generated-style-chrome>');
    expect(src).toMatch(/s\.length\(\) <= 32/);
  });
});
