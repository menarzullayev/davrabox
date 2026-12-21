-- Employees with a plain login (owner decision 2026-12-22): an organization admin creates a person with a login such as
-- `ali.valiyev`, a password and photos; the e-mail address is optional. The login is the identity provider's username (unique
-- in the realm, the provider refuses a duplicate); this column keeps it next to the member so the console can show and search
-- it. NULL for people whose username is their e-mail address (sign-up, invitations, the older "temporary password" accounts).
-- A person without an e-mail address has `email = ''` (the token carries no address; member_lookup keeps it in step).

ALTER TABLE users ADD COLUMN login text CHECK (login IS NULL OR login ~ '^[a-z0-9._-]{3,32}$');
CREATE UNIQUE INDEX users_org_login_uq ON users (org_id, login) WHERE login IS NOT NULL;
