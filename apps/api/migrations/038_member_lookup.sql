-- The database is the source of truth for a member's role (docs/adr/0004). The request path no longer calls provision_user,
-- which wrote the token's role into users on every request and could create organisations from token claims.
-- member_lookup reads the member of an EXISTING organisation, refreshes email/name only when they differ (so a normal request
-- writes nothing), and on a first sign-in (an identity-provider user, or one made in the identity provider by an admin)
-- creates the row as a plain 'member'. It never takes a role from the caller and never creates an organisation.
CREATE FUNCTION member_lookup(p_org_slug text, p_sub text, p_email text, p_name text)
RETURNS TABLE (org_id uuid, user_id uuid, role text, disabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE v_org uuid; v_user uuid; v_role text; v_disabled boolean; v_limit integer; v_used integer;
BEGIN
  SELECT o.id INTO v_org FROM organizations o WHERE o.slug = p_org_slug;
  IF v_org IS NULL THEN
    -- A slug retired by the trial retention job stays closed (the API answers 403); any other unknown slug returns no row.
    IF EXISTS (SELECT 1 FROM retired_slugs t WHERE t.slug = p_org_slug) THEN
      RAISE EXCEPTION 'organization closed' USING ERRCODE = 'DB001';
    END IF;
    RETURN;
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
REVOKE ALL ON FUNCTION member_lookup(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION member_lookup(text, text, text, text) TO davra_app;
