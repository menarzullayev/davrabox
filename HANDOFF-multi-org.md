# HANDOFF: multi-organisation accounts (decisions 88-92, DECISIONS.md)

Trigger: owner (menarzullayev@gmail.com, Google sign-in, owns an org) opened a prod invite link and got the new-account form; wants existing accounts to be invited and accept.

Decided: 88 B multi-org membership | 89 A client chooses the org per request (header), server checks the `users` row (UNIQUE(org_id, external_sub) already allows one row per org), ROLE from the database, token = identity only, no header = token org (compat) | 90 A existing account accepts with an explicit Accept/Decline after signing in with the invited email (email-bound, single-use, 7 d, hash stored; wrong email -> generic message; already a member -> no invite; seat limit on accept) | 91 A last used org remembered in the browser, switcher in the profile menu only with 2+ memberships, /j/<code> picks the org of the code | 92 B one big PR, one commit per stage.

Code facts: org comes from JWT claim `org_slug` (apps/api/src/auth/jwt.ts), guard calls `provision_user(slug, name, sub, email, name, role)` (auth.guard.ts:35-52); invite creation refuses existing emails via `invite_email_taken` (admin/invitations.ts:136, 216); invitations accept = public SECURITY DEFINER functions creating a Keycloak user (migration 022); web join page apps/web/src/landing/JoinOrg.tsx; Google/Microsoft first sign-in goes through `needsOrganization` onboarding.

Stages: 1 server (membership lookup, header X-Org, role from users row, tests incl. foreign org 403) | 2 invitations (allow existing email, accept/decline endpoints, rules) | 3 web (switcher, accept page, header, /j/ org pick) | then staging, PR, prod QA (prod QA account test-qa-prod, owner signs in; passwords never typed by the assistant on prod).
Not decided yet: leaving an organisation, what a Google user with no org does when only invited, org admin removing a member who has other orgs (membership row only), audit entries.

## STATUS (branch feat/multi-org, not pushed)
- 22e68b8 stage 1 done: migration 027 (user_membership, user_memberships), AuthGuard X-Org (role from DB), GET /v1/me/orgs, test/multi-org.test.ts (6).
- stage 2 done: migration 028 (invite_decline), invitations: create allows an email with an account elsewhere (409 only when already a member of THIS org), peek returns existingAccount, POST /v1/me/invitations/accept|decline (AuthGuard; verified invited email required; wrong email -> 403 wrong_email; role member; audit), 38 invitation tests green.
- stage 3 TODO (web): api.ts X-Org header from localStorage `davra.org` + orgs()/acceptInvite/declineInvite; JoinOrg.tsx: existingAccount -> sign in then Accept/Decline; org switcher in profile menu when 2+ orgs; /j/<code>: on 404 try the other orgs; then staging, full tests, PR, deploy, prod QA.
- Open: Google user with no org opening an invite (AuthGuard cannot pass: org_slug empty) -> needs a decision; leaving an org; admin removing a multi-org member (row only).
