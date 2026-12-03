-- Multi-organisation accounts (owner decisions 88-92, 2026-12-02). One identity-provider account (`external_sub`) may have a
-- `users` row in several organisations (UNIQUE (org_id, external_sub) already allows it). The token still names the person's
-- home organisation; a request may ask for another organisation of the same account with the X-Org header, and the API then
-- takes the organisation, the user row and the ROLE from these functions (the database), never from the token.
-- Both run before a tenant context exists, so they are narrow SECURITY DEFINER functions that only read.

-- One membership of one account: nothing is created here (provision_user stays the only way a home organisation appears).
CREATE FUNCTION user_membership(p_sub text, p_org_slug text)
RETURNS TABLE (org_id uuid, user_id uuid, role text, disabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.org_id, u.id, u.role, u.disabled
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.external_sub = p_sub AND o.slug = p_org_slug
$$;
REVOKE ALL ON FUNCTION user_membership(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_membership(text, text) TO davra_app;

-- All organisations of one account, for the switcher. Disabled memberships are listed with their flag so the app can say so.
CREATE FUNCTION user_memberships(p_sub text)
RETURNS TABLE (org_id uuid, slug text, name text, role text, disabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, o.slug, o.name, u.role, u.disabled
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.external_sub = p_sub
  ORDER BY u.created_at, o.slug
$$;
REVOKE ALL ON FUNCTION user_memberships(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_memberships(text) TO davra_app;
