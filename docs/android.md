# Android app

The Android app is a Capacitor shell (`apps/mobile`) around the hosted web client. It contains no copy of the UI: the
WebView loads `server.url` (the `/app` page of the deployment), so a web release reaches the app without a store update.
Camera, microphone and audio routing are the only device capabilities it asks for.

## Status, stated plainly

- The APK has **not been run on a device or an emulator**. This machine has no Android SDK and no Java, and the app
  was written and checked there. What exists is: the project, scripted assertions on the config and the manifest
  (run in CI), and a GitHub Actions workflow that builds it. The workflow could not be executed locally; it was
  checked for YAML syntax and reasoned through only. The first real signal is the first run of
  `.github/workflows/android.yml` on GitHub, followed by a manual test on a phone.
- Things that are written but unproven until then: the Gradle changes (manifest placeholder, `BuildConfig.APP_HOST`,
  optional signing), the `MainActivity` App Link routing, the camera/microphone prompt inside the WebView, and App
  Links verification.

## Versions (pinned) and their source

| Item | Value | Source |
|---|---|---|
| Capacitor CLI / core / android | 9.0.0 (exact, npm `latest` on 2026-12-03); `@capacitor/app` 9.0.2 | npm registry |
| Node.js for the CLI | 24 or newer (the repo uses 26) | Capacitor 9 upgrade guide ("requires NodeJS 24 or greater") |
| Android Studio (only if someone opens the project) | the version the Capacitor 9 upgrade guide names | Capacitor 9 upgrade guide / support policy |
| Android Gradle plugin | 9.4.1 | Android template of `@capacitor/cli` 9.0.0; `android/build.gradle` |
| Gradle wrapper | 9.8.2 | Android template of `@capacitor/cli` 9.0.0; `gradle-wrapper.properties` |
| JDK | 21 (CI uses Temurin 21) | `capacitor/build.gradle` of `@capacitor/android` 9.0.0 sets Java source/target 21 |
| minSdk 26 (Android 8.0), compileSdk 37, targetSdk 37 | | Android template of `@capacitor/cli` 9.0.0; `android/variables.gradle` |

Migrated from 8.6.2 by hand (the `cap migrate` tool does not support a monorepo): the files above follow the 9.0.0
template, the Cordova plugin module is gone (no Cordova plugins), `targetSdkVersion` comes from compileSdk (AGP 9).
Deliberately not taken from the template: R8 for release builds (stays off until a minified release APK is checked
on a device) and `EdgeToEdge.enable` in `MainActivity` (the system bars are driven by the ThemeBars plugin; turning
edge-to-edge on for Android 8-14 changes the layout and needs its own device check).

Documents: https://capacitorjs.com/docs/updating/9-0 and https://capacitorjs.com/docs/main/reference/support-policy.
The tests read `variables.gradle` and fail if this page stops mentioning the real minSdk 26 and targetSdk 37.
Google Play requires new apps and updates to target a recent API level; re-check the current deadline when publishing.

## Configuration

- App id `uz.davrabox.app`; Play will identify the app by it, so it must not change after the first upload.
- `DAVRA_APP_URL` (build time): the https URL of the web client, default `https://davrabox.bugvector.uz/app`. It is read
  by `capacitor.config.ts` (becomes `server.url`, and its host the only `allowNavigation` entry) and by
  `app/build.gradle` (App Links host, deep-link guard). In CI set it as a repository variable of the same name.
  Non-https values and URLs with credentials make the build fail.
- Cleartext traffic is off (`server.cleartext`, `usesCleartextTraffic="false"`), mixed content is blocked, WebView
  debugging is off, backups are off. Links to other hosts open in the system browser, not in the app.
- Permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, and for a call in
  the background `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_CAMERA`, `POST_NOTIFICATIONS`.
  No storage, location or contacts. `apps/mobile/test/android-shell.test.ts` enforces this list.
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
detection tests of the web package), then job `build` (Temurin 21, Android SDK via `android-actions/setup-android`,
`cap sync android`, `./gradlew assembleDebug`, artifact `davrabox-debug-apk`). If all four secrets exist it also builds
and uploads a signed release APK and AAB (`davrabox-release`); otherwise the job summary says "RELEASE NOT BUILT".
The main `ci.yml` is not changed and does not run these tests; this workflow is their gate.

Secrets (GitHub Actions, never in git): `ANDROID_KEYSTORE_BASE64` (base64 of the upload keystore),
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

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
4. Store listing: icon, screenshots, privacy policy URL, data safety form, content rating. The shipped launcher icon
   and splash are the Capacitor defaults and must be replaced with DavraBox artwork.

## Risks

- **Google Play may reject a pure WebView wrapper** under its minimum-functionality policy (apps that are only a
  website wrapper with no added value are a known rejection reason). Mitigations to consider before submitting: native
  features that justify the app (push notifications for meeting invites, a share-sheet integration, a native incoming
  call or foreground service for ongoing calls), and an honest listing. Only the foreground service is built. Plan for a rejection
  and a rework round, or distribute the signed APK directly (sideloading) while that is resolved.
- A remote `server.url` means the app is only as available as the web host; offline it shows only the placeholder page
  in `apps/mobile/www`. There is no connection-error screen yet.
- The ongoing-call foreground service (above) is verified by the shell tests and the CI APK build; behaviour with the
  screen off still has to be checked on real devices of several vendors (some kill background apps aggressively).
- WebView version drift: LiveKit and insertable-stream E2EE need a recent Android System WebView; very old devices
  (Android 8 with an unupdated WebView; Android 7 is no longer supported since Capacitor 9) may fail. Untested.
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
