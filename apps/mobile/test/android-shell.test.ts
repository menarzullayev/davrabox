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
    // One check-in at a time: updates are requested only inside read() and removed on every way out (taken, timeout, error).
    expect(src.match(/requestLocationUpdates\(/g)).toHaveLength(1);
    expect((src.match(/removeUpdates\(listener\)/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(src).toContain('ShellRules.FIX_TIMEOUT_MS');
    expect(src).not.toContain('getLastKnownLocation'); // never a cached position
    expect(src).toContain('approximate_only'); // Android 12+ "Approximate" is told apart from a refusal
    expect(src).not.toMatch(/call\.get(String|Int|Boolean|Object|Array|Data)/);
    expect(src).not.toMatch(/BACKGROUND_LOCATION/);
  });
  it('ThemeBars accepts a style only to look it up in the generated table', () => {
    const src = java('ThemeBarsPlugin.java');
    expect(src).toContain('// <generated-style-chrome>');
    expect(src).toMatch(/s\.length\(\) <= 32/);
  });
});

describe('pilot readiness of the shell', () => {
  const java = (f: string) => read('android', 'app', 'src', 'main', 'java', 'uz', 'davrabox', 'app', f);
  const res = (...p: string[]) => read('android', 'app', 'src', 'main', 'res', ...p);
  const main = java('MainActivity.java');

  it('checks the WebView before the bridge loads the page and shows its own update screen', () => {
    expect(main.indexOf('checkWebView();')).toBeLessThan(main.indexOf('super.onCreate(savedInstanceState)'));
    expect(main).toMatch(/protected void load\(\) \{\s+if \(!webViewOk\) return;\s+super\.load\(\);/);
    expect(main).toContain('market://details?id=');
    const rules = java('ShellRules.java');
    expect(rules).toContain('static final int MIN_WEBVIEW_MAJOR = 111;');
    // The minimum is the web build's browser target (Vite default, chrome111): no other target may be set there.
    const vite = readFileSync(join(repo, 'apps', 'web', 'vite.config.ts'), 'utf8');
    expect(vite).not.toMatch(/\btarget\s*:/);
  });

  it('survives a killed page process and a failed load instead of closing or showing a browser error', () => {
    expect(main).toMatch(/onRenderProcessGone[\s\S]*?recreate[\s\S]*?return true;/);
    expect(main).toContain('request.isForMainFrame()');
    expect(main).toContain('registerDefaultNetworkCallback'); // retries by itself when the network is back
    expect(main).toContain('unregisterNetworkCallback');
  });

  it('opens only app and invite links of the configured host', () => {
    expect(main).toContain('ShellRules.isAppLink(data.toString(), BuildConfig.APP_HOST)');
  });

  it('a second Back on the sign-in page leaves the app instead of loading that page for ever', () => {
    expect(main).toMatch(/leftSignIn && ShellRules\.leavesSignIn\(web\.getUrl\(\), previousUrl\(web\)\)\) \{\s+finish\(\);/);
  });

  it('follows the system font size up to 1.5x', () => {
    expect(main).toContain('setTextZoom(ShellRules.textZoom(');
  });

  it('keeps the screen on during a call and lets it go afterwards', () => {
    const src = java('CallServicePlugin.java');
    expect(src).toContain('addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)');
    expect(src).toContain('clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)');
  });

  it('has every shown text in English, Uzbek and Russian', () => {
    const names = (xml: string) => [...xml.matchAll(/<string name="([^"]+)"/g)].map((m) => m[1]);
    const notShown = new Set(['app_name', 'title_activity_main', 'package_name', 'custom_url_scheme']);
    const en = names(res('values', 'strings.xml')).filter((n) => !notShown.has(n)).sort();
    expect(en).toEqual(expect.arrayContaining(['webview_title', 'webview_text', 'webview_missing_text', 'webview_button', 'offline_title', 'offline_text', 'offline_button', 'file_saved']));
    expect(names(res('values-uz', 'strings.xml')).sort()).toEqual(en);
    expect(names(res('values-ru', 'strings.xml')).sort()).toEqual(en);
    // Android string resources: a bare ASCII apostrophe breaks the build; Uzbek uses ’ and ‘.
    for (const dir of ['values', 'values-uz', 'values-ru']) expect(res(dir, 'strings.xml')).not.toMatch(/>[^<]*(?<!\\)'[^<]*</);
    expect(res('layout', 'shell_message.xml')).toContain('android:fitsSystemWindows="true"');
  });

  it('builds the release with R8 and keeps our plugins by name', () => {
    const app = read('android', 'app', 'build.gradle');
    expect(app).toMatch(/release \{[\s\S]*?minifyEnabled true/);
    expect(app).toContain('targetSdk = rootProject.ext.targetSdkVersion');
    expect(app).toContain("System.getenv('ANDROID_VERSION_CODE')");
    expect(app).toContain('testImplementation "junit:junit:');
    const rules = read('android', 'app', 'proguard-rules.pro');
    expect(rules).toContain('-keep class uz.davrabox.app.** extends com.getcapacitor.Plugin { *; }');
    expect(rules).toContain('@android.webkit.JavascriptInterface <methods>;');
  });

  it('CI runs the JVM tests, uploads the debug APK under a clear name and checks the minified release', () => {
    const wf = readFileSync(join(repo, '.github', 'workflows', 'android.yml'), 'utf8');
    expect(wf).toContain('testDebugUnitTest');
    expect(wf).toContain('name: SamMeet-android-debug-apk');
    expect(wf).toContain('name: davrabox-release'); // scripts/lib/downloads.mjs reads this artifact
    expect(wf).toContain('apkanalyzer');
    expect(wf).not.toMatch(/ANDROID_KEYSTORE_PASSWORD:\s*['"]?[A-Za-z0-9]/); // only ${{ secrets.* }}, never a value
  });

  it('has the pilot checklist for the owner', () => {
    const doc = readFileSync(join(repo, 'docs', 'android-pilot.md'), 'utf8');
    expect(doc).toContain('SamMeet-android-debug-apk');
    expect(doc).toContain('Davomatdan o‘tish');
  });
});
