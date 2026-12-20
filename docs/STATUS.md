# SamMeet status

Updated 2026-12-20. SamMeet was formerly named DavraBox.

**Where things stand:** the platform runs on the staging environment (staging2) and is not used by real customers. There are
no real users yet. Launch is planned for 2028-2029. The Docker Compose bundle in `deploy/prod` is the only supported
deployment. Decisions are in [`docs/adr/`](adr/README.md).

## What works now

Verified by CI tests, browser end-to-end runs or a run on staging (last full audit: commit `6123081`, 2026-12-04).

- **Meetings:** instant and scheduled meetings with a link and passcode; 11-digit meeting codes; short-lived media tokens.
- **Call controls:** HD audio and video; screen sharing (host-only by default) with system audio where the OS allows it; noise
  suppression; background blur; gallery and speaker views; raise hand and reactions; polls; whiteboard.
- **Host controls:** mute, camera off, remove, lock, co-host and permissions. A removed participant cannot rejoin.
- **Waiting room and guests:** waiting room on by default; guest policy (off, waiting room, open); "members only" mode.
- **Chat and files:** public and private chat; file sharing with size and type limits and malware scanning.
- **Sign-in:** email and password, TOTP and passkey; SSO through SAML and OIDC.
- **Administration:** user, department, role, licence and policy management; audit log with export to a SIEM format.
- **Integrations:** Outlook/Exchange and Google Calendar; REST API with webhooks.
- **Recording and keys:** cloud recording with encrypted storage; bring-your-own-key (BYOK) for stored data.
- **Clients:** web; Windows, macOS and Linux desktop (unsigned builds); Uzbek (Latin), Russian and English interface.
- **Deployment:** on-premise package in the Compose form.

## Partial or missing (summary)

- Passcode is on by default; the plan asked for a different default. Screen-share default is host-only.
- Capacity is not measured: the plan targets 300 participants per meeting; the current limit is 100.
- End-to-end encryption is the stage-1 form (ADR 0003). A mandatory-E2EE policy and local recording in E2EE meetings are missing.
- Browsers: Chromium is tested; Firefox and Safari are not. Android is in progress; the foreground service is not done.
- Directory sync: LDAP works only in development; Active Directory is partial.
- Not built yet: AI captions and minutes, breakout rooms, legal hold, SCIM, watermark, DLP, external-domain blocking,
  air-gapped bundle, third-party CRM integrations.
- Admin 2FA is enforced on part of the admin accounts; the target is all of them.
- Microsoft sign-in is not verified on the current host.

Details and evidence for every row: [`docs/audit/FEATURE_GAP.md`](audit/FEATURE_GAP.md).

## Decided, pending

- **Deployment:** Compose only; Helm, Terraform and ArgoCD are frozen ([ADR 0001](adr/0001-compose-is-the-deployment.md)).
- **Events:** in-process; no NATS ([ADR 0002](adr/0002-no-nats-for-now.md)).
- **E2EE:** stage 1 now; per-participant keys and security code later; MLS and independent review before launch
  ([ADR 0003](adr/0003-e2ee-in-stages.md)).
- **Roles:** the database is the role source; the token identifies the user
  ([ADR 0004](adr/0004-database-is-the-role-source.md)). Implementation pending.
- **Browser tests:** four core suites (call, guest, E2EE, admin) in CI on Linux/Chromium; other suites retired while a
  replacement is built ([ADR 0005](adr/0005-core-e2e-suites-in-ci.md)).
- **Backups:** off for staging until launch preparation ([ADR 0006](adr/0006-launch-timeline-and-pre-launch-list.md)).
- **Employee attendance (HR):** planned as a separate module; geofence, face and challenge check-in, three phases
  ([ADR 0007](adr/0007-employee-attendance-module.md), overview in [`docs/attendance.md`](attendance.md)).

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
