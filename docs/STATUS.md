# SamMeet status

Updated 2026-12-21 (main `e31bcaf`; staging2 runs `sha-858a7b5`, the same code apart from a test-only change). SamMeet was
formerly named DavraBox.

**Where things stand:** the platform runs on the staging environment (staging2) and is not used by real customers. There are
no real users yet. Launch is planned for 2028-2029. The Docker Compose bundle in `deploy/prod` is the only supported
deployment. Decisions are in [`docs/adr/`](adr/README.md).

## What works now

Verified by CI tests, the browser end-to-end suites (call, guest, E2EE, admin; nightly and after each merge) or a run on
staging. The feature-by-feature audit with evidence is [`docs/audit/FEATURE_GAP.md`](audit/FEATURE_GAP.md).

- **Meetings:** instant and scheduled meetings with a link and passcode; 11-digit meeting codes; short-lived media tokens;
  personal room; the host ends a meeting for everyone.
- **Call:** HD audio and video; screen sharing (host-only by default; sound when a browser tab is shared); noise
  suppression; background blur and virtual backgrounds; gallery (paged: 25/12/6 tiles by screen size) and speaker views;
  pin and spotlight; picture-in-picture; raise hand and reactions; polls held by the server; Q&A; whiteboard.
- **Host controls:** mute, camera off, remove, lock, co-host and per-person permissions. A removed participant cannot rejoin.
- **Waiting room and guests:** waiting room on by default; guest policy (off, waiting room, open); "members only" mode.
- **Chat and files:** public and private chat kept 24 hours for a reload or a late joiner, with the host's chat policy
  applied by the server; file sharing with size and type limits and malware scanning (only in plain meetings: made before 2026-12-24 or through the API).
- **Recording:** local recording in the recorder's browser with a consent badge for everyone; the server keeps none.
- **End-to-end encryption, stages 1 and 2** ([ADR 0003](adr/0003-e2ee-in-stages.md), [`docs/e2ee.md`](e2ee.md)): automatic in
  every new meeting, by link or by code ([ADR 0009](adr/0009-automatic-e2ee.md)); media and data channel encrypted, plaintext data dropped, the browser decides encryption whatever the server says.
  **Stage 2:** a sender key per participant, new keys when someone leaves, and a security code to compare.
- **Sign-in:** email and password, TOTP and passkey; Google; SSO through SAML and OIDC; multi-organization accounts and
  invitations. The database is the source of roles ([ADR 0004](adr/0004-database-is-the-role-source.md)).
- **Administration:** users, departments, roles, licences, policies, organization owner; audit log with SIEM export;
  BYOK (Vault Transit) for stored data.
- **Integrations:** Outlook/Exchange and Google Calendar; REST API with scoped keys and signed webhooks.
- **Employee attendance** ([ADR 0007](adr/0007-employee-attendance-module.md), [`docs/attendance.md`](attendance.md)): face
  and geofence check-in with passive anti-spoof, office kiosk, check-in only from the Android app, HR tab, shifts and rosters,
  swaps, leave balances, timesheets (Excel, PDF).
- **Clients:** web; Windows, macOS and Linux desktop (unsigned builds); Android (Capacitor, debug APK); Uzbek (Latin),
  Russian and English interface.
- **Deployment:** on-premise package in the Compose form.

## Partial or missing (summary)

- Passcode is optional by default (owner decision; the plan asked for on). Screen-share sound only for a shared tab.
- Capacity is not measured: the plan targets 300 participants per meeting.
- E2EE: no MLS and no independent review yet (stage 3); no mandatory-E2EE policy.
- Browsers: Chromium is tested; Firefox and Safari are not. Android has no store build; the latest app changes (#237)
  are not yet checked on a device.
- Attendance: not yet tested on real faces and devices; the face thresholds are provisional.
- Directory sync: LDAP works only in development; Active Directory is partial.
- Not built yet: AI captions and minutes, breakout rooms, legal hold, SCIM, watermark, DLP, external-domain blocking,
  air-gapped bundle, third-party CRM integrations, iOS.
- Admin 2FA is switchable and currently off (accepted risk); the target is all admin accounts.
- Microsoft sign-in is not verified on the current host.

Details and evidence for every row: [`docs/audit/FEATURE_GAP.md`](audit/FEATURE_GAP.md).

## Decided

- **Deployment:** Compose only; the Helm, Terraform and ArgoCD files were deleted on 2026-12-25 ([ADR 0001](adr/0001-compose-is-the-deployment.md)).
- **Events:** in-process; no NATS ([ADR 0002](adr/0002-no-nats-for-now.md)).
- **E2EE:** stages 1 and 2 done (per-participant keys, re-key, security code); MLS and independent review before launch
  ([ADR 0003](adr/0003-e2ee-in-stages.md)).
- **Roles:** the database is the role source; the token identifies the user
  ([ADR 0004](adr/0004-database-is-the-role-source.md)). Done.
- **Browser tests:** four core suites (call, guest, E2EE, admin) in CI on Linux/Chromium
  ([ADR 0005](adr/0005-core-e2e-suites-in-ci.md)). Done.
- **Backups:** off for staging until launch preparation; a daily backup script exists
  ([ADR 0006](adr/0006-launch-timeline-and-pre-launch-list.md)).
- **Employee attendance (HR):** built in three phases ([ADR 0007](adr/0007-employee-attendance-module.md)).
- **Recording:** in the browser only; no server recorder.

## Pre-launch list (mandatory)

1. Versioned encryption-key ring with key rotation.
2. Per-purpose object-storage accounts.
3. Production host, with backups and restore drills.
4. MLS group keys and an independent cryptography review.
5. Signed release artefacts.

Held items that need people, money or hardware: [`docs/HELD.md`](HELD.md).

## Pointers

- Feature status with evidence: [`docs/audit/FEATURE_GAP.md`](audit/FEATURE_GAP.md)
- Bug register: [`docs/audit/BUG_REGISTER.md`](audit/BUG_REGISTER.md)
- Decisions: [`docs/adr/`](adr/README.md)
- Scope and rules: [`docs/GOAL.md`](GOAL.md)
- Earlier progress log (archived, 2026-11): [`docs/archive/PROGRESS-2026-11.md`](archive/PROGRESS-2026-11.md)
