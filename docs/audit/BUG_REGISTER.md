# Bug register (non-security)

Audit commit: `6123081` (2026-12-04). Read-only audit: no code was changed, no test files were added (decision 105).
**Updated 2026-12-21 (main `e31bcaf`):** rows R-003, R-005, R-010 and R-012 follow the current state; the rest are as audited.
Security findings are kept outside this public repository until fixed (decision 110).

**Wave 1 (decisions 112-117), merged and deployed to davrabox.bugvector.uz on 2026-12-04 as `sha-028db4d`:**

| ID | Status | Fix | Evidence after the fix |
|---|---|---|---|
| SEC-001 (medium, security) | FIXED | PR #148: browser tokens for host, co-host and org admin carried LiveKit `roomAdmin`, and every proxy forwarded LiveKit's server API (`/livekit/twirp/...`), so a host-side browser could rewrite the meeting policy kept in room metadata. Tokens now never carry `roomAdmin`; the prod and dev Caddyfiles and the Helm ingress publish only `/rtc`. | `scripts/livekit-proxy.test.mjs`; `apps/api/test/meetings.test.ts`; public host after deploy: `/livekit/twirp/...` 404, `/livekit/rtc` WebSocket reaches LiveKit (401 without a valid token). |
| BUG-001 | FIXED | PR #149: `sessionFor` accepts `joined` and `admitted`. | `apps/api/test/guest.test.ts` (open-mode guest allowed, removed guest 403); RUNTIME 2026-12-04 on staging2: an open-room guest got 200 on `GET` and `POST /v1/guest/history`. |
| BUG-002 | FIXED | PR #149: `deleteOrganization` retires the slug; `deploy/prod/delete-org.sh`. | `apps/api/test/delete-org.test.ts` (old token gets DB001 "organization closed"), 4 passed locally and in CI. |
| BUG-003 | FIXED | PR #149: `--forget-signup` for test resets; production keeps the mailbox record on purpose. | same test. |

Severity: P0 critical, P1 high, P2 medium, P3 low. Verification: CODE (read in source), TEST, RUNTIME (observed on a running
system). A defect is "confirmed" only with a root cause in the source and an observation or a deterministic code path.

## Confirmed defects

### BUG-001 (P2): a guest in a meeting without a waiting room is refused the call history (403)

- **Where:** `apps/api/src/meetings/guest.service.ts:171` and `:276`, `GuestService.join` / `GuestService.sessionFor`; endpoints `GET/POST /v1/guest/history` (`apps/api/src/meetings/history.controller.ts:65-74`).
- **Conditions:** guest mode `open` (no waiting room), for example a personal room with the waiting room off (decision 102).
- **Expected:** an admitted guest can read and add call history (chat, poll and whiteboard history), like a guest admitted from the waiting room.
- **Actual:** 403 `not admitted` on every history call.
- **Root cause:** `join` stores the session as `status = 'joined'` when the mode is `open` (`:171`), but `sessionFor` accepts only `status === 'admitted'` (`:276`). The tests cover only the waiting-room path (`apps/api/test/guest.test.ts:229-235`: pending → 403, admitted → allowed).
- **Evidence:** CODE (both lines above); RUNTIME: on 2026-12-02 an Android guest in the owner's personal room (waiting room off) got 403 on `/v1/guest/history` on davrabox.bugvector.uz.
- **Impact:** guests in open meetings miss history; repeated 403s in the client log.
- **Fix:** accept `joined` as well as `admitted` in `sessionFor` (the ban check stays).
- **Regression test:** a guest joins an `open` meeting, `sessionFor(guestToken)` returns the claims; a removed guest of an open meeting still gets 403.

### BUG-002 (P3): a deleted organisation comes back when an old token is used

- **Where:** `apps/api/src/auth/auth.guard.ts:61` calls `provision_user`; `apps/api/migrations/008_trial_signup.sql:201` (`INSERT INTO organizations ... ON CONFLICT DO NOTHING`).
- **Conditions:** an organisation row is deleted outside the product's purge (for example a database wipe), and a person still holds a valid token whose `org_slug` names it.
- **Expected:** the request is refused ("organization closed").
- **Actual:** the organisation is created again with that person in it, with the role from the token.
- **Root cause:** every authenticated request provisions the organisation from the token; only slugs in `retired_slugs` (written by the trial purge) are refused.
- **Evidence:** CODE; RUNTIME: after the staging2 wipe on 2026-12-02 an iPhone's old token recreated the organisation `test-qa-prods-team`.
- **Impact:** wipes and manual deletions are not final; operators can be surprised by "ghost" organisations.
- **Fix:** any deletion path (and the wipe runbook) writes the slug into `retired_slugs`; or `provision_user` creates organisations only for the sign-up flow.
- **Regression test:** delete an organisation through the supported path, then a request with its old token returns 403 `organization closed` and no row is created.

### BUG-003 (P3, operations): wiping test data leaves `trial_signups`, so sign-up says "email already registered"

- **Where:** the wipe procedure used on staging2 (not in the repository).
- **Evidence:** RUNTIME 2026-12-02 (fixed by hand by deleting the rows).
- **Fix:** add `trial_signups` to the wipe/reset runbook; better, ship one reset script under `scripts/`.

## Suspected issues and architecture risks (not reproduced as defects)

| ID | Area | Observation | Evidence | Owner | Next step |
|---|---|---|---|---|---|
| R-001 | Guest removal | Removing a guest bans a keyed hash of their public address for that meeting, so everyone behind the same NAT (family, office) is blocked. Documented as a design choice (PROGRESS 2026-11-24). On 2026-12-04 a fresh guest from the same household address got 403 `removed from this meeting`. | `apps/api/src/meetings/meetings.service.ts:523`; RUNTIME 2026-12-04 | A | Product decision: ban by guest session plus address, or show the host how many people share the address. |
| R-002 | TURN capacity | The production LiveKit config opens only 20 TURN relay ports (52000-52019). Each relayed participant needs one, so roughly 20 participants behind strict firewalls per server. | `deploy/prod/livekit.yaml:23-24`, `deploy/prod/docker-compose.yml` port list | B, C | Measure with real relayed clients; widen the range together with the firewall. |
| R-003 | TURN over TLS 443 | **FIXED for the shared-host deployment (staging2):** `deploy/prod/docker-compose.shared-host.yml` runs LiveKit TURN over TLS on 443 with a Caddy-issued certificate for `TURN_HOST` (`deploy/prod/README.md`). The plain single-host compose still has no TURN on 443; there clients behind UDP-blocking firewalls depend on ICE/TCP 7881. | `deploy/prod/docker-compose.shared-host.yml` (`tls_port: 443`); staging2 `.env` has `TURN_HOST` (2026-12-21) | C | Not yet checked with a real client behind a UDP-blocking firewall. |
| R-004 | Android | **FIXED in PR #151; device-checked 2026-12-04.** With the screen off or the app in the background the audio keeps going (microphone not silenced, 4+ minutes). Video cannot: Chromium (also the Android WebView) releases the camera when the app's activities stop, so the others now see the avatar instead of a frozen frame and the picture comes back when the app returns (PRs #155, #156; decision 129). | `CallForegroundService.java`, `apps/web/src/call/background-camera.ts`; live test on a Redmi (Android 15) | A | Check other vendors (battery savers). |
| R-005 | Microsoft sign-in | Redirect URIs for the current host (sammeet.uz; earlier davrabox.bugvector.uz) are not registered in Azure, so Microsoft sign-in is untested. | owner's step (2026-12-02, still open 2026-12-21) | C | Register the URIs, then run the SSO check. |
| R-006 | Web client after 401 | **CLOSED: not reproduced (2026-12-04).** Local probe: after the identity provider ended the session the client sent 1 API request per 30 s; at token expiry (300 s) 4 requests got 401, one token renewal was tried, and the page returned once to the sign-in screen. No burst, no reload loop. The 2026-12-02 burst came from the 401 defect fixed in PRs #140-#142. | `apps/web/src/session-recovery.ts`, `apps/web/src/auth.ts`; probe on the local stack | A | - |
| R-007 | Email verification | **CLOSED: by design.** Password sign-up creates the account with `emailVerified: false` on purpose; the home page offers "Verify your email -> Send verification link" and nothing is blocked meanwhile. SMTP is configured on staging2. | `apps/api/src/admin/identity-admin.ts:244` | A | Optional: one end-to-end check of the link mail on staging2. |
| R-008 | Android permissions | **CLOSED: device setting.** On the test phone the app now holds CAMERA and RECORD_AUDIO (granted, USER_SET); the 2026-12-02 refusal was the phone's own setting. The in-app request path works. | `adb shell dumpsys package uz.davrabox.app` 2026-12-04 | D | - |
| R-009 | Guest question (decision 100) | Implemented as a permanent hint instead of "ask once and store the answer". | decision 100 vs `apps/web/src/home/NewMeetingDialog.tsx` | A | Owner decision: keep the hint or implement the ask-once flow. |
| R-010 | Test coverage | **PARTLY FIXED.** The four core browser suites (call, guest, E2EE, admin) run in GitHub Actions nightly, after each merge to `main` and on demand (`.github/workflows/e2e.yml`, ADR 0005); the other suites were retired. Kept green since 2026-12-21 (#273: stack seed after ADR 0004 and face token; #276: remote-video race in the E2EE suite). Not run on pull requests (time). | `.github/workflows/e2e.yml`; runs on #273-#276 | A, C | Firefox/Safari and the retired areas (tenant switching, reconnect, token expiry) have no browser coverage. |
| R-011 | Android release build | R8 and edge-to-edge are deliberately off after Capacitor 9; the release APK/AAB is not built on PRs (no keystore secrets). | `apps/mobile/android/app/build.gradle`, `docs/android.md` | A | Build and install a release APK on a device before publishing. |
| R-012 | Backups | A daily backup script for databases, object store and keys exists (#218), but its timer is off by the owner's decision until launch preparation (ADR 0006). Copies stay on the same disk and no restore drill is recorded, so the plan's RTO/RPO cannot be met. One-off dumps are taken before every deploy. | `deploy/prod/backup/`; `docs/backup-restore.md`; ADR 0006 | C | Before any customer data: off-site copies, key escrow and a restore drill. |

## Code scanning (CodeQL)

8 alerts were open on main on 2026-12-04. Fixed in PR #152: #1/#2 certificate checks no longer turned off in e2e (local Caddy root CA trusted via NODE_EXTRA_CA_CERTS), #7 ReDoS in the LDAP DN check (linear check plus a test), #6 shell in the load-test runner (execFileSync), #17 meeting passcode always verified, #8 and #5 test-code fixes. #9 (an operator CLI uploading SAML metadata to our own Keycloak) was dismissed as won't fix by the owner.

## Live test 2026-12-04 (staging2 guests + local e2e)

Automated, without the owner: on staging2 an Android phone (the app and Chrome) and a PC guest (Edge, fake media) in the owner's personal room; host-side combinations through the repo e2e suite on the local stack; a screenshot audit of 16 screens at 4 sizes in 2 themes (128 shots: no horizontal overflow, no clipped text).

| ID | Found | Status | Evidence |
|---|---|---|---|
| LT-1 | A phone's portrait camera in a landscape tile (and the reverse) was cut to about a third and the small layer upscaled 2.3x | FIXED #154 (whole frame) | PC got 360x640 in an 830x467 cover tile |
| LT-2 | "Waiting for the host" said its title twice | FIXED #154 | screenshot before/after |
| LT-3 | A backgrounded phone left a frozen last frame on the others' screens | FIXED #155 (avatar) | PC stats: no packets, frame kept |
| LT-4 | After the app came back the camera stayed muted while its button said "on" (regression of #155) | FIXED #156 | device re-test: video back in < 12 s, app and Chrome |
| LT-5 | Guest form errors (under the field) were not announced to screen readers | FIXED #156 (focus moves to the field) | unit test fails without the fix |
| LT-6 | A long meeting name was cut mid-word in the glass call bar | FIXED #156 (ellipsis) | phone screenshot |
| LT-7 | The floating assistant button covers the right edge of full-width buttons on phones ("Start a meeting", "Join as a guest") | FIXED #158 (owner: open it from "More" on phones; elsewhere it steps aside while typing) | device check on the join form; /lab/home at 360 px |
| LT-11 | The phone "More" sheet showed icons without names (the side panel's icon-rail CSS leaked into it) | FIXED #158 | /lab/home at 360 px, flat and liquid-glass |
| LT-12 | A meeting opened by guests before the host had no host rules in the room: guests saw "Share screen" (the server still refused it) and client-side rules (chat host-only, reactions, rename) were not applied until a member joined | FIXED #160 | API test against LiveKit (fails without the fix); staging2: guest-first room shows no "Share screen" |
| LT-13 | On a PC without camera and microphone the pre-join said "access was denied" | FIXED #160 ("no camera or microphone was found") | Windows app on a PC without devices |

**Windows app, 2026-12-04** (CI build of b5f934b, unsigned, installed per user): download hash matches `latest.yml`; silent install; launch (page after about 8-11 s); sign-in page from staging2; guest join, remote video, chat both ways, leave; the title bar follows the theme. Not ready for users: unsigned (SmartScreen warning), the version stays 0.1.0 so auto-update cannot tell builds apart, and the default address is staging2.
| LT-8 | Android asks for the notification permission over the start of the first call | BY DESIGN (one time, standard Android) | device |
| LT-9 | Cloudflare's analytics beacon is injected and blocked by our CSP (console error on every page) | OPEN, P3, Cloudflare setting | browser console |
| LT-10 | Frankfurt video, 3 minutes, phone on Wi-Fi: UDP, 0 loss, 0 freezes, 0 LOSS congestion events | PASSED (decision 119 closed) | LiveKit log summary |
