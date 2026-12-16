-- Organization admins can rename their organization (owner decision 2026-12-16): the trial sign-up no longer asks for a
-- name (it is taken from the person's name), so the admin console is where the real name is set. Only the name column:
-- the slug stays (sign-in links and Keycloak attributes use it). Row-level security already limits the row to the
-- caller's own organization (tenant_org applies to UPDATE too).
GRANT UPDATE (name) ON organizations TO davra_app;
ALTER TABLE organizations ADD CONSTRAINT organizations_name_len CHECK (char_length(btrim(name)) BETWEEN 2 AND 80) NOT VALID;
