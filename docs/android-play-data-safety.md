# Google Play: Data safety notes for SamMeet (Android)

Draft of 2026-12-22 for filling in the Play Console **Data safety** form and the **permission declarations**. It is an
engineering summary written from the code and `docs/privacy-data-inventory.md` (the source of truth for every table,
retention and deletion), not legal advice. Re-check it against that inventory and the privacy policy page before
submitting, and whenever a permission in `apps/mobile/android/app/src/main/AndroidManifest.xml` changes (the shell test
`apps/mobile/test/android-shell.test.ts` fails when the permission list changes, which is the prompt to update this page).

The Android app is a shell around the web client at `https://sammeet.uz/app`: everything below is collected by the same
server whether the person uses the app or a browser. The app itself adds no SDKs, no advertising, no analytics and no
device identifiers.

## General answers

| Question | Answer | Why |
|---|---|---|
| Does the app collect or share any of the required user data types? | Yes (collects); no sharing with third parties | Accounts, meetings and attendance live on our own server |
| Is all collected data encrypted in transit? | Yes | https only; cleartext traffic is disabled in the app (`usesCleartextTraffic="false"`) |
| Can users request that their data be deleted? | Yes | The API erases a person (`DELETE /v1/me`, and org admins for their members; the inventory's "erasure"). Confirm the in-app path a person uses before submitting |
| Independent security review | No | |
| Account creation | Accounts are created by the organisation admin or by the person (free personal account) | Provide the deletion URL Play asks for (the privacy page's deletion section) |

## Data types

| Play data type | Collected | Shared | Optional? | Purpose (Play terms) | Where in the product |
|---|---|---|---|---|---|
| Personal info → Name | Yes | No | Required | App functionality, Account management | Display name in meetings, employee record |
| Personal info → Email address | Yes | No | Required for email sign-in (a login-only account has none) | Account management, App functionality | Sign-in, invitations, notifications |
| Personal info → Phone number | Yes | No | Optional | App functionality | Profile field |
| Personal info → Other info (job title, department) | Yes | No | Optional | App functionality | Profile, employee record |
| Location → **Precise location** | Yes | No | Required **only for the attendance check-in** (employees of an organisation that uses it); not collected otherwise | App functionality | One foreground reading per «Davomatdan o‘tish», compared with the office zone; stored with the check-in. Never in the background, never tracked |
| Photos and videos → Photos | Yes | No | Required for the face check-in when the organisation turned it on; optional profile picture | App functionality, Fraud prevention | Reference photos and a face crop per check-in (encrypted; retention set by the org admin); profile picture |
| Audio → Voice or sound recordings | No (see note) | No | — | — | Call audio is streamed live to the other participants and not stored by the server. Recordings are made and kept only on the recorder's device |
| Messages → Other in-app messages | Yes | No | Optional | App functionality | Meeting chat, polls, Q&A (24 hours; ciphertext only in end-to-end encrypted meetings) |
| Files and docs | Yes | No | Optional | App functionality | Files shared in a meeting (90 days) |
| App info and performance → Crash logs / Diagnostics | Yes **only if** the deployment sets a GlitchTip DSN | No | — | Analytics (diagnostics) | Web error tracking, no personal data (`apps/web/src/observability/errorTracking.ts`). If no DSN is configured in production, answer "No" |
| Device or other IDs | No | — | — | — | The app reads no advertising id, IMEI or Android id |

Note on audio and video: Play treats data that is only processed in real time and not stored ("ephemeral") differently;
check the current Play help text. Meeting video and audio pass through our media server (LiveKit) to the participants
and are not recorded on the server.

## Permission declarations Play asks about

| Permission | Declaration |
|---|---|
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | Foreground only, for the attendance check-in. No `ACCESS_BACKGROUND_LOCATION`, so no background-location declaration is needed |
| `CAMERA`, `RECORD_AUDIO` | Video meetings; the camera also for the face check-in |
| `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_CAMERA` | **Foreground service declaration required.** Use: an ongoing video call the user started keeps microphone and camera working when the screen is off or another app is in front; an ongoing notification is shown the whole time and the service stops when the call ends. Play may ask for a short video of this |
| `POST_NOTIFICATIONS` | The ongoing-call notification (Android 13+); the call works without it |
| `WRITE_EXTERNAL_STORAGE` (maxSdkVersion 28) | Saving exports to Downloads on Android 8–9 only |

## Before submitting

- Privacy policy URL: the site's privacy page (`apps/web/src/privacy/legal-privacy.ts`), reachable without signing in.
- Account deletion URL: the same page's deletion section, or a page that explains the in-app path.
- Target audience: adults (workplace tool), not designed for children.
- Minimum-functionality risk of a WebView app: see `docs/android.md` "Risks".
