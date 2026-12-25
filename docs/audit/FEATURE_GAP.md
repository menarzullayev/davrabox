# Feature gap: DavraBox against its plan, with Zoom as the behavioural reference

Audit commit: `6123081` (main, 2026-12-04; CI, CodeQL and image publish green on it). **Updated 2026-12-21 (main `e31bcaf`):** rows 5, 6, 15, 27, 29, 30, 39, 41, 51, 53, 58 and the summary follow the code as it is now; the other rows are as audited. Browser e2e suites other than `call`, `guest`, `e2ee` and `admin` were retired by ADR 0005 and are in the git history; rows naming them record the evidence of that time. Read-only audit (decisions 105, 108-111):
the scope is the plan (`Korporativ_videokonferens_platformasi_reja`, sections 2A/2B/2C and 4.4) and `docs/GOAL.md`; Zoom is
only a behavioural reference. Security findings are kept outside this public repository (decision 110).

**Status:** IMPLEMENTED, PARTIAL, BROKEN (reproduced defect), MISSING (no code and no design for it found), NOT_PLANNED
(not in the plan), UNKNOWN. **Verification:** CODE (read in source), TEST (automated test: CI on the audit commit, or the
browser e2e suites, last recorded run 2026-11-24 on an older commit, see `docs/archive/PROGRESS-2026-11.md`), RUNTIME (observed on a running
system: the staging2 end-to-end run of 2026-12-02 on davrabox.bugvector.uz, or a local probe), NOT_VERIFIED.
**Owner:** A DavraBox code, B LiveKit configuration/integration, C infrastructure/external setup, D third-party behaviour.

A keyword match is not treated as evidence: every IMPLEMENTED row names the code and a test or a run. A MISSING row means no
code, configuration or design document was found for it in `apps/`, `deploy/`, `scripts/` or `docs/`.

## Zoom references used (official pages, read 2026-12-04)

| Topic | Fact used | Source |
|---|---|---|
| Breakout rooms | up to 100 rooms, pre-assignment, automatic or manual assignment, broadcast, close with a 60 s countdown (the product page says 50 sessions; the support article is newer) | https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0062540 |
| E2EE | turning it on disables cloud recording, live transcription, polls/surveys, AI features, whiteboard and live streaming; participants compare a security code | https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0065408 |
| Co-host / alternative host | co-host is assigned during the meeting and cannot start it; an alternative host is set when scheduling and can start it | https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0064033 |
| Capacity | 100 (Basic/Pro), 300 (Business), 500 (Enterprise); large-meeting add-ons above that | https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0068002 |
| Webinars | separate product, presenter/audience format, from 500 attendees | https://www.zoom.com/en/products/webinars/ |

Waiting-room defaults and caption plans could not be confirmed on an official page and are not used.

## 2A: MVP (corporate core)

| # | Plan item | Status | Verification | Evidence | Owner | Limitation / recommendation (acceptance) |
|---|---|---|---|---|---|---|
| 1 | Instant and scheduled meetings, link, passcode | IMPLEMENTED | TEST, RUNTIME | `apps/api/src/meetings/meetings.service.ts`; e2e `call`, `home`; staging2 run 2026-12-02 | A | Recurring meetings are a Zoom feature the plan does not ask for (NOT_PLANNED). |
| 2 | Waiting room | IMPLEMENTED | TEST, RUNTIME | `settings/catalog.ts` `waitingRoom` (default on); e2e `hostcontrols`, `guest` | A | - |
| 3 | Passcode on by default (plan 4.4) | PARTIAL | CODE | `apps/api/src/admin/policies.ts:19` `requirePasscode: false`; `settings/catalog.ts:27` default false | A | Plan says passcode and waiting room are on by default. **Owner decision 115 (2026-12-04): the passcode stays optional by default; deliberate deviation from 4.4.** |
| 4 | Up to 100 participants (2B: 300) | PARTIAL | CODE | `policies.ts` `maxParticipants` 2..300; `deploy/prod/livekit.yaml` `max_participants: 300` | B, C | Configured, not measured: the HELD list has no capacity numbers above the local load test. Acceptance: a measured 100- and 300-participant run on the target host. |
| 5 | HD video and audio | IMPLEMENTED | RUNTIME | LiveKit SFU (`livekit-server v1.13.11`, `livekit-client 2.26.3` with a one-line patch, see `docs/e2ee.md`); staging2 run 2026-12-02 (PC, iPhone, Android) | B, D | KPIs (join time, latency) not measured in production, see row 57. |
| 6 | Screen or window sharing with system audio | PARTIAL | CODE | `apps/web/src/call/ShareDialog.tsx` `displayMediaOptions`: sound is captured only when a browser tab is shared (`audio: choice === 'browser'`, `systemAudio: 'exclude'`); `call/AudioSink.tsx` plays it for everyone | A, D | Whole-screen and window shares carry no sound since the safer share dialog (#200). Acceptance for the plan: an opt-in for system audio where the OS allows it. |
| 7 | Screen sharing host-only by default (plan 4.4) | IMPLEMENTED | TEST | `settings/catalog.ts` `screenShare` default `host` since PR #149 (decision 116), deployed 2026-12-04; `apps/api/test/settings.test.ts` | A | Was `all` at the audit commit. Stored choices are kept. |
| 8 | Noise suppression | IMPLEMENTED | TEST | e2e `noise` | A, D | - |
| 9 | Background blur | IMPLEMENTED | TEST | e2e `blur`; `@livekit/track-processors 0.8.3` | A, D | Tested with a fake camera; quality on real faces and CPU cost on weak laptops not measured. |
| 10 | Gallery and speaker views | IMPLEMENTED | TEST | e2e `layout` | A | - |
| 11 | Enlarge the shared screen | UNKNOWN | NOT_VERIFIED | not checked in this audit | A | Check in a browser run. |
| 12 | Raise hand, reactions | IMPLEMENTED | TEST | e2e `chat`, `incall` | A | - |
| 13 | Host controls: mute, camera off, remove, lock, co-host, permissions | IMPLEMENTED | TEST | e2e `hostcontrols`, `cohost`; LiveKit grants in `meetings.service.ts:777-785` | A, B | Alternative host (Zoom) is NOT_PLANNED. Browser tokens no longer carry LiveKit admin rights (SEC-001, fixed in PR #148). |
| 14 | A removed participant cannot rejoin | IMPLEMENTED | TEST, RUNTIME | member bans (`meeting_bans`), guest bans by address hash (`meetings.service.ts:523`) | A | The guest ban covers everyone behind the same public address: see BUG_REGISTER R-001. |
| 15 | Public and private chat | IMPLEMENTED | TEST | e2e `call`, `e2ee`; `apps/api/src/meetings/history.service.ts` | A | Kept 24 hours for a reload or a late joiner (decisions 74-76). The server applies the host's chat policy to what is stored and names the sender itself (#274). |
| 16 | File sharing with limits | IMPLEMENTED | TEST | `apps/api/src/files/` (ClamAV, size/type rules); e2e `files` | A | Refused in E2EE meetings by design. |
| 17 | Email and password, TOTP, passkey | IMPLEMENTED | TEST | Keycloak; e2e `totp`, `passkey`, `signup` | A, D | Email verification after password sign-up was seen missing on 2026-12-02 (BUG_REGISTER R-007). |
| 18 | Admin 2FA on 100% of admin accounts (plan KPI) | PARTIAL | CODE | switchable (`scripts/keycloak-admin-2fa.mjs`), currently off by the owner's decision (accepted risk) | A | Owner decision 2026-12-25: optional for everybody, turned on in the profile. |
| 19 | SSO: SAML and OIDC | IMPLEMENTED | TEST, RUNTIME | Keycloak realm; e2e `sso`; Google sign-in on staging2 2026-12-02 | C, D | Microsoft sign-in NOT_VERIFIED: redirect URIs for the current host are not registered (owner's Azure step). |
| 20 | Active Directory / LDAP | PARTIAL | TEST | LDAP federation in the dev SSO compose (`deploy/compose/docker-compose.sso.yml`, seed `sso/ldap/50-seed.ldif`), e2e `sso` | C | Proven against a local OpenLDAP only; no production LDAP configuration or runbook. |
| 21 | Admin console: users, departments, roles, licences, policies, audit log | IMPLEMENTED | TEST | `apps/api/src/admin/`, `apps/web/src/admin/`; e2e `admin`; audit chain `docs/AUDIT.md` | A | - |
| 22 | Outlook/Exchange and Google Calendar | IMPLEMENTED | CODE, TEST | `apps/api/src/calendar/` (OAuth, events) with CI tests | C | Not run against real Google/Microsoft accounts (needs third-party apps). |
| 23 | REST API and webhooks | IMPLEMENTED | TEST | `apps/api/src/ext-api/`; CI tests | A | - |
| 24 | Web: Chrome, Edge, Firefox, Safari | PARTIAL | TEST | browser e2e runs in Chromium only; iPhone Safari used on 2026-12-02 | A, D | Firefox and desktop Safari not verified. Acceptance: one call suite per browser. |
| 25 | Windows, macOS, Linux desktop | IMPLEMENTED | TEST | `apps/desktop/` (Electron); builds in CI; e2e `desktop` | C | Unsigned builds; code signing is in HELD.md. |
| 26 | Uzbek (Latin), Russian, English | IMPLEMENTED | TEST | i18n tests (`apps/web/src/i18n.test.ts`) | A | Native-speaker review is open (PROGRESS). |

## 2B: Enterprise

| # | Plan item | Status | Verification | Evidence | Owner | Limitation / recommendation (acceptance) |
|---|---|---|---|---|---|---|
| 27 | E2EE with MLS + SFrame, security-code check | PARTIAL | TEST | `apps/web/src/e2ee/` (`sender-keys.ts`, `sender-crypto.ts`), `apps/api/src/meetings/e2ee-relay.service.ts`; `docs/e2ee.md`; e2e `e2ee` | A, D | Stages 1 and 2 done (#273, stage 2 PR): a sender key per participant exchanged through the API as ciphertext, new keys on every join and leave, a security code to compare; the link still authenticates announcements. Missing: MLS and an independent cryptography review (stage 3). |
| 28 | Admin can make E2EE mandatory (org or groups) | MISSING | CODE | no such field in `apps/api/src/admin/policies.ts`; only a per-person default (`settings/catalog.ts:31`) | A | Add an organisation policy that forces E2EE and blocks non-E2EE meetings. |
| 29 | Cloud recording, encrypted storage, retention | NOT_PLANNED | CODE | server recorder removed (#215, #220, migration 035); `POST .../recording/start` answers 410 | A | Owner decision 2026-12-15: recording happens in the recorder's browser only (row 30); the server keeps no recordings. |
| 30 | Local recording (the only recording in E2EE mode, plan 4.3) | IMPLEMENTED | TEST | `apps/web/src/call/local-recording/` (MediaRecorder in the browser, consent badge for everyone); #212, #215 | A | Works in E2EE meetings too; "who may record" is the host's setting. Files stay on the recorder's device. |
| 31 | BYOK | IMPLEMENTED | TEST | `apps/api/src/byok/` (Vault Transit, CI with a real Vault) | A, C | - |
| 32 | Legal hold | MISSING | CODE | none found | A | - |
| 33 | Audit export to SIEM | IMPLEMENTED | TEST | `apps/api/src/audit/` (CSV/JSON/CEF export, signed forwarder) | A | - |
| 34 | SCIM provisioning | MISSING | CODE | `docs/sso.md:153` and `:173` say "later phase" | A | Plan 2B. Deprovisioning today happens at the next sign-in only. |
| 35 | Watermark (also plan 4.4 for confidential meetings) | MISSING | CODE | none found | A | - |
| 36 | DLP policies | MISSING | CODE | none found | A | - |
| 37 | Block external domains | MISSING | CODE | only a disposable-domain filter for sign-up (`signup/disposable-domains.ts`) | A | Guest policy (row 55) covers "members only", not domain rules. |
| 38 | Breakout rooms | MISSING | CODE | no code, configuration or design in the repository; GOAL.md definition of done lists them | A, B | Highest-priority gap: required by the plan and by GOAL. Zoom reference: up to 100 rooms, pre-assign, broadcast, timed close. |
| 39 | Polls | IMPLEMENTED | TEST, RUNTIME | `apps/api/src/meetings/polls.service.ts` (ballots held by the API, migration 046); e2e `e2ee` (poll and vote over the encrypted channel) | A | Q&A also exists (beyond the plan). In E2EE meetings the definition is sealed in the browser; the server counts option numbers only. |
| 40 | 300 participants | PARTIAL | CODE | see row 4 | B, C | Unmeasured. |
| 41 | On-premise package | IMPLEMENTED | TEST, RUNTIME | Docker Compose bundle `deploy/prod` (staging2); Helm chart validated on kind but frozen (ADR 0001) | C | Compose is the only supported deployment. |
| 42 | Air-gapped mode / bundle script | MISSING | CODE | no air-gap script in `scripts/` or `deploy/`; GOAL definition of done asks for it | C | - |
| 43 | Bitrix24 integration | MISSING | CODE | none found | A | - |
| 44 | Telegram bot integration | MISSING | CODE | Telegram is used only for alert routing (`deploy/prod/observability/alertmanager.yml`) | A | - |
| 45 | Meeting-quality statistics for admins | MISSING | CODE | connection quality is shown only inside the call UI; nothing in `apps/api/src/admin` or `apps/web/src/admin` | A, B | Collect LiveKit connection-quality/webhook data per meeting and show it in the admin console. |

## 2C: next stage

| # | Plan item | Status | Verification | Evidence | Owner | Note |
|---|---|---|---|---|---|---|
| 46 | Persistent team chat (channels, DMs, files) | MISSING | CODE | none found | A | 2C. |
| 47 | Webinars and live streams (YouTube, Telegram), 1,000+ viewers | MISSING | CODE | none found | A, B | 2C. |
| 48 | AI captions, minutes, summary (uz/ru, local model on-prem) | MISSING | CODE | only the in-app help assistant (`apps/api/src/assistant/`) exists; no meeting transcription | A | 2C. Zoom disables these in E2EE; the plan does the same (4.3). |
| 49 | Meeting-room app | MISSING | CODE | none found | A | 2C. |
| 50 | SIP/H.323 gateway | MISSING | CODE | none found | B, C | 2C. |
| 51 | Mobile apps: Android | PARTIAL | TEST, RUNTIME | `apps/mobile` (Capacitor 9, debug APK built in CI); used on phones on staging 2026-12-02 and 2026-12-04 | A | Foreground service for ongoing calls (#151, device-checked 2026-12-04); invite links handed to the open app and downloads (#237, not yet device-checked); no Play Store build; R8 and edge-to-edge deliberately off. |
| 52 | Mobile apps: iOS | MISSING | CODE | no iOS platform in `apps/mobile` | A | 2C; Apple account is in HELD.md. |
| 53 | Whiteboard | IMPLEMENTED | TEST, RUNTIME | `apps/web/src/call/board/` + history service; e2e `e2ee` (drawing reaches the other side) | A | Already built although listed as 2C. |

## 4.4: meeting access rules

| # | Rule | Status | Verification | Evidence | Owner | Note |
|---|---|---|---|---|---|---|
| 54 | 11+ digit meeting ID; media JWT valid 5-10 minutes with explicit grants | IMPLEMENTED | CODE, RUNTIME | 11-digit codes (e.g. 146 9856 6077); `apps/api/src/config.ts:64` `MEETING_TOKEN_TTL_SECONDS` default 600, max 900; grants `meetings.service.ts:777` | A, B | 128-bit token in the link: UNKNOWN for non-E2EE links (E2EE links carry a 256-bit key in the fragment). |
| 55 | "Members only" and guest management | IMPLEMENTED | TEST, RUNTIME | `guestPolicy` off/waiting_room/open, `effectiveGuestMode`; personal room exception (decision 102) | A | - |
| 56 | Attempt limits, then CAPTCHA, then temporary block | PARTIAL | TEST | Redis-backed limits with 429 for passcodes, joins and failed authentication (`apps/api/src/rate-limit/`); ALTCHA only on sign-up | A | No CAPTCHA step on meeting join. |

## Section 13: quality KPIs

| # | KPI | Status | Note |
|---|---|---|---|
| 57 | Join success >= 99.5%, join time <= 3 s, audio latency <= 150 ms, drop-outs <= 1% | UNKNOWN | Metrics exist (`davra_*` join results and HTTP latency, `docs/observability.md`) but no production measurement is recorded. |
| 58 | Uptime >= 99.9%, RTO/RPO <= 4 h / 15 min | UNKNOWN | A daily backup script exists (#218) but its timer is off by the owner's decision until launch preparation (ADR 0006); copies stay on the same disk and no restore drill is recorded, so RTO/RPO cannot be met yet. |

## Summary

- **Implemented and tested:** the MVP core (rows 1-2, 5, 7-17, 19, 21-23, 25-26), local recording, BYOK, SIEM export, polls held by the server, whiteboard, guests, the Compose on-prem bundle.
- **Partial:** passcode default differs from the plan (owner decision 115), screen-share sound only for a shared browser tab, capacity unmeasured, E2EE stage 1 only (no per-participant keys, rekey, security code or MLS), LDAP only in dev, browsers other than Chromium, Android without a store build.
- **Not planned any more:** server-side (cloud) recording (owner decision 2026-12-15).
- **Missing from 2B (commercial release):** breakout rooms (also in GOAL), mandatory E2EE policy, legal hold, SCIM, watermark, DLP, external-domain blocking, air-gapped bundle, Bitrix24, Telegram bot, admin quality statistics.
- **Missing from 2C:** team chat, webinars/streaming, AI captions and minutes, room app, SIP/H.323, iOS.
- **Unknown:** production KPIs, link token strength for non-E2EE links, shared-screen zoom.
- **Beyond the plan:** employee attendance (face and geofence check-in, kiosk, shifts, leave balances, timesheets; `docs/attendance.md`, ADR 0007).
