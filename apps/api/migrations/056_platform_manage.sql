-- The platform administrator manages every organisation (owner decision 2026-12-23): the API guard lets an account listed in
-- PLATFORM_OWNER_SUBS open the admin and attendance calls of any organisation, named in the X-Manage-Org header. The person gets
-- no user row in that organisation: they are never one of its members, employees or seats. What they do is recorded under the
-- user id of their own account (foreign keys to users(id) do not depend on the tenant).

-- The organisation to manage (personal workspaces never; a suspended one too, that is how it is looked into) and the acting
-- user: the person's row in that organisation when they are a member there, else their oldest row.
CREATE FUNCTION platform_manage(p_sub text, p_slug text)
RETURNS TABLE (org_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, (SELECT u.id FROM users u WHERE u.external_sub = p_sub ORDER BY (u.org_id = o.id) DESC, u.created_at, u.id LIMIT 1)
  FROM organizations o
  WHERE o.slug = p_slug AND o.kind = 'organization'
$$;

-- Which of these actors are platform administrators, so an organisation's audit log can name them (their rows are in another tenant).
CREATE FUNCTION platform_actors(p_subs text[], p_ids uuid[])
RETURNS TABLE (user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id FROM users u WHERE u.id = ANY(p_ids) AND u.external_sub = ANY(p_subs)
$$;

REVOKE ALL ON FUNCTION platform_manage(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_actors(text[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_manage(text, text) TO davra_app;
GRANT EXECUTE ON FUNCTION platform_actors(text[], uuid[]) TO davra_app;
