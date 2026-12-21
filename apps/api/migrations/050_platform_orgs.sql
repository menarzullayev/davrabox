-- Organisations are opened only by the platform administrator (owner decision 2026-12-22). The platform console
-- (/v1/platform/orgs, guarded by PLATFORM_OWNER_SUBS) lists, creates, renames and suspends organisations; nothing else creates
-- one any more: self-serve sign-up opens personal workspaces (048), and create_trial_org is no longer callable by the app.
--
-- * organizations.suspended_at: a suspended organisation keeps its data, but nobody signs in to it (member_lookup raises
--   DB002, the API answers 403), the organisation switcher refuses it, and its meeting codes stop resolving for guests.
-- * The console's cross-tenant reads and writes go through narrow SECURITY DEFINER functions; the application role still has
--   no way to read or change another tenant's rows directly.

ALTER TABLE organizations ADD COLUMN suspended_at timestamptz;

-- The owner role (which runs the functions below) already reads every organisation and user (007) and inserts
-- organisations (008); renaming and suspending needs an UPDATE policy of its own. It never applies to davra_app.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY platform_owner_update_orgs ON organizations FOR UPDATE TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Self-serve organisations are gone: the application can no longer create a trial organisation.
REVOKE EXECUTE ON FUNCTION create_trial_org(text, text, text, text, integer, integer, integer) FROM davra_app;

-- The organisations of the platform (personal workspaces are not organisations and are not listed), with member counts.
CREATE FUNCTION platform_orgs()
RETURNS TABLE (id uuid, slug text, name text, created_at timestamptz, suspended_at timestamptz, members bigint, admins bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, o.slug, o.name, o.created_at, o.suspended_at,
         (SELECT count(*) FROM users u WHERE u.org_id = o.id AND NOT u.disabled),
         (SELECT count(*) FROM users u WHERE u.org_id = o.id AND NOT u.disabled AND u.role = 'org_admin')
  FROM organizations o
  WHERE o.kind = 'organization'
  ORDER BY o.created_at DESC, o.slug
$$;

-- One organisation and its administrators (name and email only), for the console's detail view.
CREATE FUNCTION platform_org_admins(p_org uuid)
RETURNS TABLE (user_id uuid, display_name text, email text, is_owner boolean, disabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.display_name, u.email, (o.owner_user_id = u.id), u.disabled
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.org_id = p_org AND o.kind = 'organization' AND u.role = 'org_admin'
  ORDER BY u.created_at, u.id
$$;

-- Creates an organisation (no trial, no licence limits). A taken or reserved slug gets a numeric suffix; retired slugs are
-- never reused (a leftover identity-provider user of a purged organisation must not land in a new one).
CREATE FUNCTION create_platform_org(p_slug text, p_name text)
RETURNS TABLE (org_id uuid, slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_base text := lower(p_slug);
  v_try text;
  v_id uuid;
  v_i integer := 0;
BEGIN
  IF v_base !~ '^[a-z0-9][a-z0-9-]{1,47}$' THEN RAISE EXCEPTION 'invalid slug' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(p_name)) < 2 OR char_length(p_name) > 200 THEN RAISE EXCEPTION 'invalid name' USING ERRCODE = '22023'; END IF;
  LOOP
    v_try := CASE WHEN v_i = 0 THEN v_base ELSE v_base || '-' || (v_i + 1)::text END;
    IF v_try IN ('admin', 'api', 'app', 'www', 'auth', 'demo', 'status', 'platform') OR EXISTS (SELECT 1 FROM retired_slugs t WHERE t.slug = v_try) THEN
      v_i := v_i + 1; CONTINUE;
    END IF;
    INSERT INTO organizations (slug, name, kind) VALUES (v_try, btrim(p_name), 'organization') ON CONFLICT (slug) DO NOTHING RETURNING id INTO v_id;
    EXIT WHEN v_id IS NOT NULL;
    v_i := v_i + 1;
    IF v_i > 200 THEN RAISE EXCEPTION 'no free slug' USING ERRCODE = '54000'; END IF;
  END LOOP;
  RETURN QUERY SELECT v_id, v_try;
END $$;

-- Renames and/or suspends (true) or resumes (false) an organisation; NULL leaves a field as it is. Personal workspaces are
-- not touched. Returns the organisation after the change, or nothing when there is no such organisation.
CREATE FUNCTION platform_org_update(p_org uuid, p_name text, p_suspended boolean)
RETURNS TABLE (id uuid, slug text, name text, suspended_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  IF p_name IS NOT NULL AND (char_length(btrim(p_name)) < 2 OR char_length(p_name) > 200) THEN RAISE EXCEPTION 'invalid name' USING ERRCODE = '22023'; END IF;
  RETURN QUERY
  UPDATE organizations o SET
    name = COALESCE(btrim(p_name), o.name),
    suspended_at = CASE WHEN p_suspended IS NULL THEN o.suspended_at WHEN p_suspended THEN COALESCE(o.suspended_at, now()) ELSE NULL END
  WHERE o.id = p_org AND o.kind = 'organization'
  RETURNING o.id, o.slug, o.name, o.suspended_at;
END $$;

-- member_lookup v2 (replaces 038): identical, except that a suspended organisation refuses every sign-in (SQLSTATE DB002).
CREATE OR REPLACE FUNCTION member_lookup(p_org_slug text, p_sub text, p_email text, p_name text)
RETURNS TABLE (org_id uuid, user_id uuid, role text, disabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE v_org uuid; v_suspended timestamptz; v_user uuid; v_role text; v_disabled boolean; v_limit integer; v_used integer;
BEGIN
  SELECT o.id, o.suspended_at INTO v_org, v_suspended FROM organizations o WHERE o.slug = p_org_slug;
  IF v_org IS NULL THEN
    IF EXISTS (SELECT 1 FROM retired_slugs t WHERE t.slug = p_org_slug) THEN
      RAISE EXCEPTION 'organization closed' USING ERRCODE = 'DB001';
    END IF;
    RETURN;
  END IF;
  IF v_suspended IS NOT NULL THEN
    RAISE EXCEPTION 'organization suspended' USING ERRCODE = 'DB002';
  END IF;

  SELECT u.id, u.role, u.disabled INTO v_user, v_role, v_disabled
    FROM users u WHERE u.org_id = v_org AND u.external_sub = p_sub;

  IF v_user IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('seats:' || v_org::text, 0));
    SELECT l.seats_limit INTO v_limit FROM org_licenses l WHERE l.org_id = v_org;
    IF v_limit IS NOT NULL THEN
      SELECT count(*) INTO v_used FROM users u WHERE u.org_id = v_org AND NOT u.disabled;
      IF v_used >= v_limit THEN
        RAISE EXCEPTION 'seat limit reached' USING ERRCODE = '53400';
      END IF;
    END IF;
    INSERT INTO users (org_id, external_sub, email, display_name, role)
      VALUES (v_org, p_sub, p_email, p_name, 'member')
      ON CONFLICT (org_id, external_sub) DO NOTHING;
  ELSIF NOT v_disabled THEN
    UPDATE users u SET email = p_email, display_name = p_name
     WHERE u.id = v_user AND (u.email IS DISTINCT FROM p_email OR u.display_name IS DISTINCT FROM p_name);
  END IF;

  RETURN QUERY SELECT u.org_id, u.id, u.role, u.disabled FROM users u WHERE u.org_id = v_org AND u.external_sub = p_sub;
END $$;

-- The organisation switcher (X-Org) refuses a suspended organisation like one the account does not belong to.
CREATE OR REPLACE FUNCTION user_membership(p_sub text, p_org_slug text)
RETURNS TABLE (org_id uuid, user_id uuid, role text, disabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.org_id, u.id, u.role, u.disabled
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.external_sub = p_sub AND o.slug = p_org_slug AND o.suspended_at IS NULL
$$;

-- Meeting codes of a suspended organisation stop resolving for guests (they look unknown).
CREATE OR REPLACE FUNCTION guest_meeting_lookup(p_code text) RETURNS TABLE (org_id uuid, meeting_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.org_id, m.id FROM meetings m JOIN organizations o ON o.id = m.org_id
   WHERE m.code = p_code AND p_code ~ '^[0-9]{11,12}$' AND o.suspended_at IS NULL
$$;

REVOKE ALL ON FUNCTION platform_orgs() FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_org_admins(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION create_platform_org(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_org_update(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_orgs() TO davra_app;
GRANT EXECUTE ON FUNCTION platform_org_admins(uuid) TO davra_app;
GRANT EXECUTE ON FUNCTION create_platform_org(text, text) TO davra_app;
GRANT EXECUTE ON FUNCTION platform_org_update(uuid, text, boolean) TO davra_app;
