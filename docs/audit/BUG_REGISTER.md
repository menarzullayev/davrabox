# Bug register (non-security)

Audit commit: `6123081` (2026-12-04). Read-only audit: no code was changed, no test files were added (decision 105).
Security findings are kept outside this public repository until fixed (decision 110).

**Wave 1 (decisions 112-117), merged and deployed to davrabox.bugvector.uz on 2026-12-04 as `sha-028db4d`:**

| ID | Status | Fix | Evidence after the fix |
|---|---|---|---|
| SEC-001 (medium, security) | FIXED | PR #148: browser tokens for host, co-host and org admin carried LiveKit `roomAdmin`, and every proxy forwarded LiveKit's server API (`/livekit/twirp/...`), so a host-side browser could rewrite the meeting policy kept in room metadata. Tokens now never carry `roomAdmin`; the prod and dev Caddyfiles and the Helm ingress publish only `/rtc`. | `scripts/livekit-proxy.test.mjs`; `apps/api/test/meetings.test.ts`; public host after deploy: `/livekit/twirp/...` 404, `/livekit/rtc` WebSocket reaches LiveKit (401 without a valid token). |
| BUG-001 | FIXED (runtime re-check with a real guest pending) | PR #149: `sessionFor` accepts `joined` and `admitted`. | `apps/api/test/guest.test.ts` (open-mode guest allowed, removed guest 403). |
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
| R-003 | TURN over TLS 443 | The single-host deployment has no TURN on 443; clients behind UDP-blocking firewalls depend on ICE/TCP 7881. | `docs/HELD.md` (TURN rows) | C | Needs a host with 443 for TURN (HELD). |
| R-004 | Android | No foreground service: call audio may stop when the screen turns off or the app is in the background. | `docs/android.md:101` | A | Add a foreground service with a call notification; test on devices. |
| R-005 | Microsoft sign-in | Redirect URIs for davrabox.bugvector.uz are not registered in Azure, so Microsoft sign-in is untested. | owner's step (2026-12-02) | C | Register the URIs, then run the SSO check. |
| R-006 | Web client after 401 | A burst of repeated requests after 401 was seen on 2026-12-02, before PRs #140-#142 fixed the 401 itself. Guards exist (`apps/web/src/session-recovery.ts:4` 15 s gap, single renewal in `auth.ts`). | RUNTIME before the fix | A | Re-check once with an expired session; close if quiet. |
| R-007 | Email verification | After a password sign-up on 2026-12-02 the email stayed unverified. Cause not analysed. | RUNTIME 2026-12-02 | A, C | Trace the Keycloak verify-email flow on the local stack. |
| R-008 | Android permissions | Camera and microphone were refused inside the app on the test phone on 2026-12-02; may be the phone's site settings. | RUNTIME 2026-12-02 | A, D | Re-test with permissions reset. |
| R-009 | Guest question (decision 100) | Implemented as a permanent hint instead of "ask once and store the answer". | decision 100 vs `apps/web/src/home/NewMeetingDialog.tsx` | A | Owner decision: keep the hint or implement the ask-once flow. |
| R-010 | Test coverage | The browser e2e suites (`apps/e2e`, 40+ files) do not run in CI; their last recorded pass is 2026-11-24 on an older commit. UI regressions are caught only by hand. | `.github/workflows/ci.yml` (no e2e job) | A, C | Run a smoke subset (call, guest, hostcontrols) in CI against the compose stack. |
| R-011 | Android release build | R8 and edge-to-edge are deliberately off after Capacitor 9; the release APK/AAB is not built on PRs (no keystore secrets). | `apps/mobile/android/app/build.gradle`, `docs/android.md` | A | Build and install a release APK on a device before publishing. |
| R-012 | Backups | Backups and DR are off by the owner's decision, so the plan's RTO/RPO cannot be met. Only one-off dumps taken before deploys exist. | PROGRESS 2026-11-24 | C | Decide before any customer data. |
