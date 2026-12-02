-- Invitations for people who already have an account (owner decisions 88-92): the person signs in, sees the organisation and
-- chooses Accept or Decline. Decline ends the invitation for good; only the invited email can do it (the API checks the verified
-- email of the signed-in account and passes it here).
CREATE FUNCTION invite_decline(p_hash text, p_email text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (
    UPDATE org_invitations SET revoked_at = now()
     WHERE token_hash = p_hash AND lower(email) = lower(p_email) AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM d);
$$;
REVOKE ALL ON FUNCTION invite_decline(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION invite_decline(text, text) TO davra_app;
