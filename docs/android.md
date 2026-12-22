# Android app

The Android app is a Capacitor shell (`apps/mobile`) around the hosted web client. It contains no copy of the UI: the
WebView loads `server.url` (the `/app` page of the deployment), so a web release reaches the app without a store update.
It asks for camera, microphone and audio routing (calls), and foreground location (the attendance check-in).
The owner's pilot checklist (Uzbek) is `docs/android-pilot.md`; Play Data safety notes are `docs/android-play-data-safety.md`.

## Status, stated plainly

- The debug APK is built by `.github/workflows/android.yml` on every change to the app and was used on phones against
  staging on 2026-12-02 and 2026-12-04 (camera and microphone prompt, calls, background audio with the foreground
  service; see `docs/audit/BUG_REGISTER.md` R-004 and the live-test rows).
- Not yet checked on a device: the changes of #237 (invite links handed to the open app, downloads on Android 9 and
  10+), App Links verification on the current host, the pilot-readiness changes of 2026-12-22 (below), and a release
  build with R8 (CI only proves the plugin classes survive minification); there is no Play Store build.

## Versions (pinned) and their source

| Item | Value | Source |
|---|---|---|
| Capacitor CLI / core / android | 9.2.0 (exact; 9.0.0 on 2026-12-03, raised by the Dependabot batch #256); `@capacitor/app` 9.0.2 | npm registry |
| Node.js for the CLI | 24 or newer (the repo uses 26) | Capacitor 9 upgrade guide ("requires NodeJS 24 or greater") |
| Android Studio (only if someone opens the project) | the version the Capacitor 9 upgrade guide names | Capacitor 9 upgrade guide / support policy |
| Android Gradle plugin | 9.4.1 | Android template of `@capacitor/cli` 9.0.0; `android/build.gradle` |
| Gradle wrapper | 9.8.2 | Android template of `@capacitor/cli` 9.0.0; `gradle-wrapper.properties` |
| JDK | 21 (CI uses Temurin 21) | `capacitor/build.gradle` of `@capacitor/android` 9.0.0 sets Java source/target 21 |
| minSdk 26 (Android 8.0), compileSdk 37, targetSdk 37 | | Android template of `@capacitor/cli` 9.0.0; `android/variables.gradle` |

Migrated from 8.6.2 by hand (the `cap migrate` tool does not support a monorepo): the files above follow the 9.0.0
template, the Cordova plugin module is gone (no Cordova plugins), `targetSdkVersion` comes from compileSdk (AGP 9).
Deliberately not taken from the template: `EdgeToEdge.enable` in `MainActivity` (the system bars are driven by the
ThemeBars plugin; turning edge-to-edge on for Android 8-14 changes the layout and needs its own device check). R8 is on
for release builds since 2026-12-22 (see "Release build" below).

Why these SDK levels:

- **minSdk 26 (Android 8.0)** is the lowest Capacitor 9 supports. Android 8 and newer is practically every phone still in
  use; Android 7 and older cannot get a WebView recent enough for the web client anyway (see "WebView" below).
- **targetSdk 37** (Android 17) is above Google Play's target-API requirement (new apps and updates must target the API
  level of the previous year's Android release; re-check the date in Play Console). Targeting 35+ means Android 15+ draws
  the app edge to edge; Capacitor's SystemBars plugin pads the WebView by the system bar and cutout insets (or passes
  them to the page as `env(safe-area-inset-*)` on WebView 140+ when the page uses `viewport-fit=cover`).

Documents: https://capacitorjs.com/docs/updating/9-0 and https://capacitorjs.com/docs/main/reference/support-policy.
The tests read `variables.gradle` and fail if this page stops mentioning the real minSdk 26 and targetSdk 37.
Google Play requires new apps and updates to target a recent API level; re-check the current deadline when publishing.

## Configuration

- App id `uz.davrabox.app`; Play will identify the app by it, so it must not change after the first upload.
- `DAVRA_APP_URL` (build time): the https URL of the web client, default `https://sammeet.uz/app`. It is read
  by `capacitor.config.ts` (becomes `server.url`, and its host the only `allowNavigation` entry) and by
  `app/build.gradle` (App Links host, deep-link guard). In CI set it as a repository variable of the same name.
  Non-https values and URLs with credentials make the build fail.
- Cleartext traffic is off (`server.cleartext`, `usesCleartextTraffic="false"`), mixed content is blocked, WebView
  debugging is off, backups are off. Links to other hosts open in the system browser, not in the app.
- Permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, for a call in
  the background `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_CAMERA`, `POST_NOTIFICATIONS`,
  for the check-in `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` (foreground only), and `WRITE_EXTERNAL_STORAGE`
  up to Android 9 for saving files. No background location, media reading or contacts.
  `apps/mobile/test/android-shell.test.ts` enforces this list.
- Ongoing call (decision 123): when a call connects, the web client calls the `CallService` plugin
  (`apps/web/src/platform/call-service.ts`), which starts `CallForegroundService` with an ongoing notification ("DavraBox
  call in progress", uz/ru/en). Its types are microphone and camera, limited to the permissions already granted, so the
  call keeps both working with the screen off or another app in front. It stops when the call ends or the app is swiped
  away. On Android 13+ the notification permission is asked once; without it the service still runs. Accepted risks:
  battery use, and Google Play reviews background camera use closely.
- Web side: `apps/web/src/platform/capacitor.ts` detects the shell (`window.Capacitor`). If camera or microphone access
  fails, the call screen shows an actionable message (open phone settings, allow camera and microphone) instead of the
  generic one. There is no "install the desktop app" prompt in the web client today; `isCapacitorShell()` is what such
  a prompt must check before it renders.

## Device compatibility (pilot readiness, 2026-12-22)

What the shell does on each kind of device. "CI" = checked by the JVM unit tests (`app/src/test`, `ShellRules`) or the
shell test; everything else is for the pilot (`docs/android-pilot.md`).

| Area | Behaviour | Checked |
|---|---|---|
| WebView | Before the bridge starts, `MainActivity` reads the Android System WebView version. Below 111 (the web build's browser target, Vite 8 default `chrome111`), or no WebView at all (disabled/uninstalled), the page is not loaded: a native screen says "Update Android System WebView" with a button to its Play Store page. Huawei's own WebView (`com.huawei.webview`) uses different numbers and is not blocked by version | CI (rules), pilot |
| CPU (32/64-bit) | The app has no native libraries of its own (Java + the system WebView), so one APK runs on armeabi-v7a, arm64-v8a and x86/x86_64 | build |
| Small screens (320–360 dp), tablets, foldables, landscape | Rotation is not locked; size and fold changes are handled without restarting the activity (`configChanges`); the native screens scroll. The page layouts themselves are the web client's | pilot |
| Notch, cutout, gesture navigation | Capacitor SystemBars insets (see "Why these SDK levels"); native screens use `fitsSystemWindows` | pilot |
| Dark mode | Launch screen and native screens are dark (brand background); system bars follow the page theme (ThemeBars). No forced WebView darkening | pilot |
| Font size | Page text follows the system font size up to 1.5x (`setTextZoom`), so 1.3x is applied in full; beyond 1.5x it stays at 1.5x to keep layouts usable | CI (rules), pilot |
| Low memory | If Android kills the page's renderer (low RAM) or it crashes, the activity is recreated with a fresh WebView instead of the app closing | pilot |
| No network / server error | A main-frame load error or 5xx shows the native "No connection to SamMeet" screen with "Try again"; it also retries by itself when a network becomes available. Back on that screen leaves the app | pilot |
| Back | Unchanged: the page decides on its own pages; sign-in pages go back in history | shell test |
| Calls | Screen stays on while a call runs (`FLAG_KEEP_SCREEN_ON`, cleared when it ends); foreground service keeps mic/camera in the background; notification permission asked once on Android 13+. Audio routing (speaker, wired and Bluetooth headsets) is the WebView's default WebRTC routing; the app does not switch audio modes | shell test, pilot |
| Downloads | Exports and recordings go to Downloads with a localized "Saved to Downloads: name" toast | pilot |
| Battery saver | Reported to the page (liquid-glass falls back to CSS glass) | shell test |

### Check-in on the device

- **Camera**: the check-in screen asks for camera and location through `LocationCheck.requestPermissions` after its
  explanation; a refusal (also "don't ask again") shows a button to the app's permission screen.
- **Location**: `LocationCheck.getLocation` listens to GPS and network providers at once and keeps the most accurate
  fresh fix (cached fixes older than 10 s are ignored). Within 25 m it answers at once; after 8 s any fix within the
  server's 100 m limit; after 25 s the best fix so far (the server then says "low accuracy, N m"); with no fix at all,
  `timeout`. Listeners are always removed: one reading per check-in, no tracking, never in the background.
- **Approximate only** (Android 12+ "Approximate"): reported as `approximate_only`; the page says to turn on
  "Precise location" and opens the app settings.
- **Location switch off**: `location_disabled`; the page opens the location settings.
- **Mock location**: `Location.isMock()` (Android 12+) / `isFromMockProvider()`; if any fix of the reading was mock, the
  answer says so and the server refuses it.
- **App sent to the background during a check-in**: the reading keeps its 25 s limit and then answers or times out; the
  page can retry. Camera capture in the page stops while the app is hidden (WebView behaviour).
- **Slow or no network**: the position is read on the phone; sending the check-in is the page's request and shows its
  own error.

## Deep links (Android App Links)

`https://<host>/app?join=<code>` (also with `#k=<key>` for end-to-end encrypted meetings) opens the app. Three parts:

1. The manifest has an `autoVerify` intent filter for `https`, the host of `DAVRA_APP_URL` and path prefix `/app`.
2. `MainActivity` forwards such a link to the WebView, only when host and path match, preserving the fragment.
3. The host must publish `/.well-known/assetlinks.json`. The web build writes it when
   `ANDROID_SHA256_CERT_FINGERPRINT` is set (colon-separated SHA-256 of the signing certificate; comma-separated for
   several, see below); otherwise the route returns 404 and the app still works but links go through the browser. For
   the web image pass it as a build argument: `docker build -f apps/web/Dockerfile --build-arg
   ANDROID_SHA256_CERT_FINGERPRINT=... .` from the repository root.

Verify after release: `curl https://<host>/.well-known/assetlinks.json`, then
`adb shell pm get-app-links uz.davrabox.app` on a phone.

## CI build

`.github/workflows/android.yml`: job `checks` (typecheck and tests of `apps/mobile`, plus the asset-links and shell
detection tests of the web package), then job `build` (Temurin 21, the runner's Android SDK, `cap sync android`,
`./gradlew testDebugUnitTest assembleDebug`, artifact **`SamMeet-android-debug-apk`**, kept 30 days: the pilot build,
file `SamMeet-<version>-<run number>-debug.apk`). The release is always built with R8 and checked with `apkanalyzer`
that every plugin method the page calls is still in the APK; `mapping.txt` is uploaded as `SamMeet-android-r8-mapping`.
If all four secrets exist the release APK and AAB are signed and uploaded (`davrabox-release`, the name
`scripts/lib/downloads.mjs` reads); otherwise the job summary says "RELEASE NOT SIGNED".

`versionCode` is the workflow's run number (`ANDROID_VERSION_CODE`), so every CI build installs over the previous one;
`versionName` comes from `ANDROID_VERSION_NAME` (default 0.1.0).

### Release build (R8)

`minifyEnabled true` and `shrinkResources true` for release. Capacitor's consumer rules keep annotated plugins;
`app/proguard-rules.pro` also keeps every class of `uz.davrabox.app` that extends `Plugin`, the activity and the
service by name, and `@JavascriptInterface` methods. Stack traces from a release build are read back with the
`SamMeet-android-r8-mapping` artifact of the same run.
The main `ci.yml` is not changed and does not run these tests; this workflow is their gate.

Secrets (GitHub Actions → Settings → Secrets and variables → Actions, never in git):

| Secret | What |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of the upload keystore file (`base64 -w0 upload.keystore`) |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias inside the keystore |
| `ANDROID_KEY_PASSWORD` | key password |
| `ANDROID_DEBUG_KEYSTORE_BASE64` | optional: one debug key for every CI debug build, so the pilot APK installs over the last one |

All five exist in the repository as of 2026-12-22 (set 2026-11-25 and 2026-12-04). The owner must confirm that the
four release secrets hold **their own** long-term upload key (kept offline as well); if not, replace them before the
first Play upload, because Play binds the app to the first upload key (with Play App Signing it can be reset only
through Google support).

## What the owner must supply for a store release

1. A Google Play developer account (one-time registration fee; identity verification; new personal accounts also face
   Google's closed-testing requirement before production, check the current rules).
2. An upload key: create it yourself with `keytool -genkeypair -v -keystore upload.keystore -alias upload -keyalg RSA
   -keysize 2048 -validity 10000`, keep the file and passwords offline, store them as the four secrets above. Use Play
   App Signing so Google holds the app signing key.
3. The Digital Asset Links fingerprint: the SHA-256 of the certificate that signs what users install. With Play App
   Signing that is the **app signing certificate shown in Play Console (App integrity)**, not the upload key; for a
   sideloaded release APK it is the upload key (`keytool -list -v -keystore upload.keystore`). Put both, comma
   separated, into `ANDROID_SHA256_CERT_FINGERPRINT` for the web build.
4. Store listing: icon, screenshots, privacy policy URL, data safety form (`docs/android-play-data-safety.md`),
   content rating, and the foreground-service declaration for the ongoing call.

## Risks

- **Google Play may reject a pure WebView wrapper** under its minimum-functionality policy (apps that are only a
  website wrapper with no added value are a known rejection reason). Mitigations to consider before submitting: native
  features that justify the app (push notifications for meeting invites, a share-sheet integration, a native incoming
  call or foreground service for ongoing calls), and an honest listing. Only the foreground service is built. Plan for a rejection
  and a rework round, or distribute the signed APK directly (sideloading) while that is resolved.
- A remote `server.url` means the app is only as available as the web host; when the app page cannot be loaded the
  native "No connection to SamMeet" screen shows (see "Device compatibility").
- The ongoing-call foreground service (above) is verified by the shell tests and the CI APK build; behaviour with the
  screen off still has to be checked on real devices of several vendors (some kill background apps aggressively).
- WebView version drift: the app refuses WebView older than 111 with an update screen (see "Device compatibility").
  Phones without Google Play (no way to update the WebView) stay on that screen. Huawei WebView is not version-checked.
- Camera/microphone permission flow is Capacitor's `BridgeWebChromeClient`; it requests the Android runtime
  permission when the page calls `getUserMedia`. Whether the "denied" path reaches the message above on every Android
  version is unverified.

## Distribution from our own site (owner decision 135, 2026-12-04)

The APK is given out from the site's `/downloads/` (scripts/publish-downloads.mjs) and is the **release** build signed
with the upload key (CI artifact `davrabox-release`), never the debug build. Until the four signing secrets exist the
Android download is not published. Moving from the debug build to the release build changes the signature: a phone with
the debug build must uninstall it first (its app data is lost).

Google's developer verification also covers apps installed from outside Google Play on certified devices: from
2026-09-30 in Brazil, Indonesia, Singapore and Thailand, worldwide from 2027. Before it reaches Uzbekistan the app must
be registered under a verified developer (Android Developer Console or Play Console, US$25 once for full distribution;
the free tier allows 20 devices). Re-check the dates before relying on them.
