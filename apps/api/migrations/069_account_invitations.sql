-- An organisation's administrator adds a person who already has a SamMeet account (owner request 2026-12-25). The administrator
-- names the account by its exact email or login; the person sees the invitation inside the app and accepts or declines it.
-- Nobody is put into an organisation without their own yes, and no list of accounts is ever given to an organisation.
--
-- account_sub: the invited account; NULL for an invitation by email link. `email` then holds what the administrator typed: the
-- address, or the login of an account that signs in with one.
-- department_id: where the person goes once they accept.
ALTER TABLE org_invitations ADD COLUMN account_sub text;
ALTER TABLE org_invitations ADD COLUMN department_id uuid;
ALTER TABLE org_invitations ADD CONSTRAINT org_invitations_department_fk
  FOREIGN KEY (department_id, org_id) REFERENCES departments (id, org_id) ON DELETE SET NULL (department_id);
CREATE INDEX org_invitations_account_idx ON org_invitations (account_sub) WHERE account_sub IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX org_invitations_email_idx ON org_invitations (lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- The account that signs in with exactly this email or login.
CREATE FUNCTION account_find(p_key text) RETURNS TABLE (sub text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.external_sub, u.display_name FROM users u
   WHERE u.erased_at IS NULL AND p_key <> '' AND (lower(u.email) = lower(p_key) OR u.login = lower(p_key))
   ORDER BY u.created_at DESC, u.id LIMIT 1
$$;

-- The live invitations of one account: those made for the account, and those sent to its address when that is verified (p_email
-- is '' otherwise). `needs_email`: found by its address, which has to be verified before the person can accept.
CREATE FUNCTION my_invitations(p_sub text, p_email text)
RETURNS TABLE (id uuid, org_name text, expires_at timestamptz, needs_email boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT i.id, o.name, i.expires_at, strpos(i.email, '@') > 0 AND lower(i.email) <> lower(p_email)
    FROM org_invitations i JOIN organizations o ON o.id = i.org_id
   WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() AND o.suspended_at IS NULL
     AND (i.account_sub = p_sub OR (p_email <> '' AND lower(i.email) = lower(p_email)))
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.org_id = i.org_id AND u.external_sub = p_sub)
   ORDER BY i.created_at
$$;

-- Takes one of them, atomically (invite_release gives it back). An invitation by address needs that address, verified.
CREATE FUNCTION my_invitation_claim(p_id uuid, p_sub text, p_email text)
RETURNS TABLE (id uuid, org_id uuid, org_slug text, org_name text, department_id uuid, login text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE org_invitations i SET accepted_at = now()
    FROM organizations o
   WHERE i.id = p_id AND o.id = i.org_id AND o.suspended_at IS NULL
     AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
     AND ((i.account_sub = p_sub AND strpos(i.email, '@') = 0) OR (p_email <> '' AND lower(i.email) = lower(p_email)))
  RETURNING i.id, i.org_id, o.slug, o.name, i.department_id,
    (SELECT u.login FROM users u WHERE u.external_sub = p_sub AND u.login IS NOT NULL ORDER BY u.created_at LIMIT 1)
$$;

-- Declining needs no verified address when the invitation was made for the account itself.
CREATE FUNCTION my_invitation_decline(p_id uuid, p_sub text, p_email text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (
    UPDATE org_invitations i SET revoked_at = now()
     WHERE i.id = p_id AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
       AND (i.account_sub = p_sub OR (p_email <> '' AND lower(i.email) = lower(p_email)))
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM d)
$$;

REVOKE ALL ON FUNCTION account_find(text), my_invitations(text, text), my_invitation_claim(uuid, text, text), my_invitation_decline(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION account_find(text), my_invitations(text, text), my_invitation_claim(uuid, text, text), my_invitation_decline(uuid, text, text) TO davra_app;
