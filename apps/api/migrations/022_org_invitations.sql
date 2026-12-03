-- Invite links (owner decisions 25-31 of 2026-12-02).
--
-- An admin invites a person by email; the API returns a link carrying a random token. Only the SHA-256 of the token is stored,
-- so a database leak yields no usable link. The invitee opens the link, chooses a name and password, and only then is the
-- account (and its seat) created. An invitation is bound to one email, works once, and expires (7 days, set by the API).
--
-- The admin side uses the normal tenant policy. The invitee has no tenant context yet, so the public side goes through
-- three narrow SECURITY DEFINER functions (peek, claim, release) and a boolean "is this email taken" check.

CREATE TABLE org_invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email       text NOT NULL CHECK (length(email) BETWEEN 3 AND 255),
  token_hash  text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at  timestamptz
);

-- One live invitation per email and organization: a new one revokes the old one (the API does that before inserting).
CREATE UNIQUE INDEX org_invitations_live_uq ON org_invitations (org_id, lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX org_invitations_org_idx ON org_invitations (org_id, created_at DESC);

ALTER TABLE org_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_org_invitations ON org_invitations
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON org_invitations TO davra_app;

-- What the invitation page shows: the organization and the email, nothing else. Nothing for a used, revoked or expired link.
CREATE FUNCTION invite_peek(p_hash text) RETURNS TABLE (org_name text, email text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.name, i.email, i.expires_at
    FROM org_invitations i JOIN organizations o ON o.id = i.org_id
   WHERE i.token_hash = p_hash AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now();
$$;

-- Marks the invitation used in one statement, so two simultaneous acceptances cannot both win.
CREATE FUNCTION invite_claim(p_hash text) RETURNS TABLE (id uuid, org_id uuid, org_slug text, email text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE org_invitations i SET accepted_at = now()
   WHERE i.token_hash = p_hash AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
  RETURNING i.id, i.org_id, (SELECT o.slug FROM organizations o WHERE o.id = i.org_id), i.email;
$$;

-- Undoes a claim when creating the account failed, so the person can try again with the same link.
CREATE FUNCTION invite_release(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE org_invitations SET accepted_at = NULL WHERE id = p_id AND accepted_at IS NOT NULL;
$$;

-- Creation-time check: is there already an account with this email (in any organization)?
CREATE FUNCTION invite_email_taken(p_email text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(p_email));
$$;

REVOKE ALL ON FUNCTION invite_peek(text), invite_claim(text), invite_release(uuid), invite_email_taken(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION invite_peek(text), invite_claim(text), invite_release(uuid), invite_email_taken(text) TO davra_app;
