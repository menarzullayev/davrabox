# 0008. Account model: personal accounts, organisations opened by the platform administrator

Status: Accepted, 2026-12-22

## Context
Until now every sign-up opened a new organisation on a 7-day trial, and its first user became the organisation
administrator. That made every visitor an "organisation" with an admin console, attendance and a seat count, although most
people only want to hold a meeting. Real organisations (companies that also use the attendance module) need a vetted
administrator, not a self-serve trial.

## Decision
- **Personal accounts.** Sign-up (`/app/signup`, `POST /v1/public/signup`, a first social sign-in) asks only for a name, an email
  address and a password and opens a personal account. Internally it is a one-seat workspace: `organizations.kind = 'personal'`
  (migration 049, `create_personal_workspace`). Its user has the `member` role, so the admin console and the attendance tab are
  not shown. An account without any workspace gets one automatically and idempotently (`POST /v1/onboarding/personal`).
- **Limits of a personal account** (`apps/api/src/signup/limits.ts`, `PERSONAL`): 100 participants per meeting, 60 minutes per meeting, no
  end date. The hour applies to the whole standard plan, organisations included (`STANDARD_MINUTES`, owner decision 2026-12-25); the
  "max" plan has no time limit. The licence row carries the caps and no `trial_ends_at`.
- **Meetings are open to everyone in a personal account.** Anyone with the link or the code joins (through the waiting room by
  default, or directly). "Only my organisation" is not offered there.
- **Organisations are opened only by the platform administrator**, the account listed in `PLATFORM_OWNER_SUBS`. The console at
  `/platform` (API `/v1/platform/orgs`, migration 050) lists organisations with member counts, opens one together with its
  first administrator (name, login = email address for now, a temporary password that must be changed at the first sign-in),
  renames and suspends it. Every change is audited in the organisation's own log. Self-serve organisation creation is gone:
  `POST /v1/onboarding/organization` answers 410 and the application role may no longer call `create_trial_org`.
- **The platform administrator works in every organisation; an organisation's administrator only in their own** (owner decision
  2026-12-23). In HR (`/hr`) and administration (`/admin`) the platform administrator chooses the organisation; the web app then
  sends `X-Manage-Org: <slug>`. The API (`auth.guard.ts`, migration 056) accepts that header only from an account in
  `PLATFORM_OWNER_SUBS` and only on `/v1/admin/*` and `/v1/attendance/*`, never for meetings, files or anybody's own settings,
  and never for a personal account. No membership is created, so they take no seat and are not listed among the employees.
  Opening an organisation is written to its audit log (at most hourly) as `platform.org.open`, and everything they change is
  logged there under "platform administrator". `GET /v1/platform/attendance/today` gives today's attendance of all active
  organisations in one view. Everybody else sending the header gets 403.
- **Suspending an organisation** stops its members from signing in to it (`member_lookup` refuses, `user_membership` skips it)
  and makes its meeting links unknown to guests. The data is kept; resuming restores access.
- **Meeting visibility in an organisation.** A member chooses "Only my organisation" (`guest_mode = 'off'`) or "Everyone"
  (`waiting_room` or `open`), within the organisation's guest policy. The API enforces it on the join path: a person outside
  the organisation gets 403 `org_only` for an organisation-only meeting. A signed-in person from another workspace joins an
  "everyone" meeting through the guest path under their own name.
- **Existing organisations are kept** as they are (`kind = 'organization'`).
- Employee logins by username (without an email address) are a separate decision.
- **One account, several organisations** (2026-12-25). An organisation administrator can ask an existing account to join
  (exact email or login; migration 069); the person accepts or declines on their home screen. Nobody is added without their own
  yes, and an organisation is never given a list of accounts. Role, department, attendance and photos are separate in each
  organisation. A device that never chose opens the person's organisation, not their personal account.

## Consequences
- The super admin is a configuration value, not a database role; changing it needs a redeploy. Only that account sees the
  "Platform" link; the API checks it on every console request.
- A personal account cannot invite colleagues (one seat). A team that needs shared administration asks the platform
  administrator for an organisation.
- Trial "organisations" people opened for themselves before migration 050, and never used as one (no employees, zones or
  departments), became personal accounts in migration 057, so the platform console lists only real organisations.
- The platform administrator attaches further administrators to an organisation with `POST /v1/platform/orgs/:id/admins`.
- The trial machinery (`trial_ends_at`, the trial sweeper limits) stays for organisations that still have a trial licence.
