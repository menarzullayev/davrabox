# Employees with a login, a password and face photos ("Xodim qo‘shish")

Owner decision of 2026-12-22: organisations are created by the platform super admin; an organisation admin adds employees by
entering first name, last name, login, password and photos. The employee signs in to the app with that login and checks in
with a face scan compared against those photos plus the office location.

## Admin console

The admin panel or the people page → "Add employee" offers three ways (owner request 2026-12-25):

1. **Create a new account**: the form below.
2. **Someone already on SamMeet**: the administrator types the person's exact email or login and sees a short name ("Ali V.") to
   check. There is no list to browse: the people of other organisations are none of an organisation's business. The person gets
   an invitation on their home screen and joins as a member once they accept; an invitation by address needs that address
   verified. Then the administrator adds the face photos under "Account and photos".
3. **Invite by email**: a personal link.

A person may belong to several organisations with one account. Role, department, start date, photos and attendance are separate
in each; the login, email and password belong to the person, so an organisation they joined later cannot change them
(`external: true` in the account view, `shared_account` on a change). The header's list, also on the check-in screen, changes
between organisations; a new device starts in the organisation, not in the personal account.

One form: first name, last
name, login, password (show/hide, generate, copy; optional "change at first sign-in", off by default), optional e-mail, role,
group, one to five face photos (file or webcam) and the employee's consent tick. Each row's "more" menu has **Account and
photos**: change names, login, e-mail, set a new password, replace all photos.

Rules (the same on the page and in the API):

- login: 3–32 of `a-z 0-9 . _ -`, unique in the identity provider realm (Keycloak refuses a duplicate: `login_taken`);
- password: 12–128 characters, not the login or the e-mail, not trivially simple (`weakPassword`, shared with sign-up);
- photos: JPEG/PNG, up to 5 MB each, at most 5; consent is required with photos.

## API

```
POST  /v1/admin/employees            multipart: firstName, lastName, login, password, email?, role?, departmentId?,
                                     hiredOn?, mustChangePassword?, consent=true, consentVersion, photos (1-5 files)
GET   /v1/admin/employees/:userId    account view (never a password) + hiredOn + photo list
POST  /v1/admin/invitations/find-account   { key } -> { name, member }; 404 no_such_account; 60 an hour per administrator
POST  /v1/admin/invitations/account        { key, departmentId? } -> { invitation }
GET   /v1/me/invitations                   what waits for this account's answer; POST .../:id/accept, .../:id/decline
PATCH /v1/admin/employees/:userId    multipart: any of firstName, lastName, login, email, password (+ mustChangePassword),
                                     hiredOn ('' clears it), photos (+ consent, consentVersion) - photos replace all current ones
```

**Start date** (`hiredOn`, "Ishga kirgan sana", column `users.hired_on`, migration 051; owner decision 2026-12-22): a calendar
date `YYYY-MM-DD`; the form fills in today (Asia/Tashkent) for a new employee. Attendance treats the days before it as "not
employed yet": the timesheet (grid and every export) leaves them blank and counts nothing for them (no absent day, no planned
or worked hours), the person's own month history starts there, today's overview does not expect someone who starts later, and the
check-in-first screen asks for nothing. NULL (people created before this column, or a
cleared field) means not known: no cut-off. Existing people are not backfilled from `created_at`, which is when the account was
made, not when the person started. Changing it alone does not touch Keycloak.

Create is all-or-nothing: the photos go through the face service first (nothing is stored), then the Keycloak account is
created, then the photos are sealed and stored and one transaction writes the member, the attendance employee and the photo
rows. If that fails, the stored objects and the Keycloak account are removed again; only if that removal fails too does the
answer say exactly what is left (`partial_identity`, with the login). Edit writes the database first, then the Keycloak profile,
then the password (the one step that cannot be undone) inside the transaction; a refusal puts the profile back and rolls back.

Who may change whose sign-in: the owner's account only the owner; another administrator's login, e-mail or password only the
owner (`owner_protected`, `admin_protected`). Passwords are only forwarded to Keycloak: never logged, stored, audited or
returned. Audit: `admin.employee.create`, `admin.employee.update`, `attendance.photo.add`, `attendance.photo.delete`.

## Identity provider

- Sign-in by username is the realm default (`registrationEmailAsUsername` off); sign-in by e-mail stays on
  (`loginWithEmailAllowed`) for everybody who has an address.
- The e-mail attribute is optional in the user profile (`deploy/keycloak/*.json`). On a running realm the import does not
  apply that: run `node scripts/keycloak-onboarding.mjs --env-file .env` (step 5 "user profile") once after deploying, or a
  login-only employee is asked for an e-mail address at the first sign-in.
- Tokens of a login-only employee carry no `email`; the API accepts them when `preferred_username` is a valid login and the token
  names an organisation (`apps/api/src/auth/jwt.ts`). `users.email` is `''` for them and `users.login` (migration 048) holds
  the login.
