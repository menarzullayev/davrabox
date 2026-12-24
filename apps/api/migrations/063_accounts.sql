-- Erasing a person (review 2026-12-24, E2 and E3).

-- Does the sign-in account belong to anybody's place in another organisation, blocked places included? Then it is not ours to
-- delete: account_used_elsewhere() left blocked places out, and the erasure waited for ever on an account of another organisation.
CREATE FUNCTION account_known_elsewhere(p_sub text, p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM users u WHERE u.external_sub = p_sub AND u.org_id <> p_org AND u.erased_at IS NULL)
$$;
REVOKE ALL ON FUNCTION account_known_elsewhere(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION account_known_elsewhere(text, uuid) TO davra_app;

-- The erased owner of a personal account may sign up again with the same address: the mailbox record lets go of the old
-- workspace (create_personal_workspace takes over a record without one). Only the caller's own, personal workspace.
CREATE FUNCTION release_personal_mailbox() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE trial_signups s SET org_id = NULL
   WHERE s.org_id = nullif(current_setting('app.current_org', true), '')::uuid
     AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = s.org_id AND o.kind = 'personal')
$$;
REVOKE ALL ON FUNCTION release_personal_mailbox() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION release_personal_mailbox() TO davra_app;
