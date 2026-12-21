-- Personal accounts (owner decision 2026-12-22, "like Zoom"): anyone may open an account and host meetings without an
-- organisation. Behind the scenes such an account gets a PERSONAL WORKSPACE: an organizations row of kind 'personal' with
-- exactly one member, so every tenant table, row-level security policy and meeting path keeps working unchanged.
--
-- * organizations.kind: 'organization' (every existing row, trial ones included: they stay real organisations) or 'personal'.
-- * A personal workspace never expires (no trial_ends_at) and has one seat (nobody else can be provisioned into it); its
--   meeting size and length limits live in org_licenses.max_participants / max_meeting_minutes like a trial's.
-- * The one-account-per-mailbox record (trial_signups) is shared with trials under a distinct hash prefix chosen by the API,
--   so the daily sign-up cap counts both and a mailbox whose trial was purged can still open a personal account.

ALTER TABLE organizations
  ADD COLUMN kind text NOT NULL DEFAULT 'organization' CHECK (kind IN ('organization', 'personal'));
CREATE INDEX organizations_kind_idx ON organizations (kind) WHERE kind = 'personal';

-- Creates a personal workspace, its licence and the one-per-mailbox record. Raises SQLSTATE 23505 (constraint
-- trial_signups_email_hash_key) when the mailbox already holds a live workspace. A mailbox record left by a deleted
-- workspace (org_id NULL) is taken over. Slugs follow create_trial_org's rules (reserved and retired slugs are skipped).
CREATE FUNCTION create_personal_workspace(p_slug text, p_name text, p_email_hash text, p_ip_hash text, p_participants integer, p_minutes integer)
RETURNS TABLE (org_id uuid, slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_base text := lower(p_slug);
  v_try text;
  v_id uuid;
  v_i integer := 0;
  v_n integer;
BEGIN
  IF v_base !~ '^[a-z0-9][a-z0-9-]{1,47}$' THEN RAISE EXCEPTION 'invalid slug' USING ERRCODE = '22023'; END IF;
  IF p_participants < 2 OR (p_minutes IS NOT NULL AND p_minutes < 1) THEN RAISE EXCEPTION 'invalid limits' USING ERRCODE = '22023'; END IF;

  IF EXISTS (SELECT 1 FROM trial_signups s WHERE s.email_hash = p_email_hash AND s.org_id IS NOT NULL) THEN
    RAISE EXCEPTION 'mailbox already has a workspace' USING ERRCODE = '23505', CONSTRAINT = 'trial_signups_email_hash_key';
  END IF;

  LOOP
    v_try := CASE WHEN v_i = 0 THEN v_base ELSE v_base || '-' || (v_i + 1)::text END;
    IF v_try IN ('admin', 'api', 'app', 'www', 'auth', 'demo', 'status', 'platform') OR EXISTS (SELECT 1 FROM retired_slugs t WHERE t.slug = v_try) THEN
      v_i := v_i + 1; CONTINUE;
    END IF;
    INSERT INTO organizations (slug, name, kind) VALUES (v_try, left(p_name, 200), 'personal') ON CONFLICT (slug) DO NOTHING RETURNING id INTO v_id;
    EXIT WHEN v_id IS NOT NULL;
    v_i := v_i + 1;
    IF v_i > 200 THEN RAISE EXCEPTION 'no free slug' USING ERRCODE = '54000'; END IF;
  END LOOP;

  INSERT INTO org_licenses (org_id, seats_limit, trial_ends_at, max_participants, max_meeting_minutes)
  VALUES (v_id, 1, NULL, p_participants, p_minutes);
  INSERT INTO trial_signups AS s (org_id, email_hash, ip_hash) VALUES (v_id, p_email_hash, p_ip_hash)
    ON CONFLICT (email_hash) DO UPDATE SET org_id = EXCLUDED.org_id, ip_hash = EXCLUDED.ip_hash, created_at = now()
    WHERE s.org_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'mailbox already has a workspace' USING ERRCODE = '23505', CONSTRAINT = 'trial_signups_email_hash_key';
  END IF;
  RETURN QUERY SELECT v_id, v_try;
END $$;

-- The organisation switcher needs to know which entry is the personal workspace (it is shown as "Personal", and the
-- organisation-only screens are hidden there).
DROP FUNCTION user_memberships(text);
CREATE FUNCTION user_memberships(p_sub text)
RETURNS TABLE (org_id uuid, slug text, name text, role text, disabled boolean, kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, o.slug, o.name, u.role, u.disabled, o.kind
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.external_sub = p_sub
  ORDER BY u.created_at, o.slug
$$;

REVOKE ALL ON FUNCTION user_memberships(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_memberships(text) TO davra_app;
REVOKE ALL ON FUNCTION create_personal_workspace(text, text, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_personal_workspace(text, text, text, text, integer, integer) TO davra_app;
