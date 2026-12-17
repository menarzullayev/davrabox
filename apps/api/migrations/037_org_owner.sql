-- Organization owner (owner decision 2026-12-17, "like Zoom"): one person per organization who cannot be demoted, disabled
-- or erased by the other admins, and who alone hands the organization over to another admin. The owner is always an
-- org_admin, so tokens, Keycloak roles and every admin check stay as they are; this column only marks which admin it is.
ALTER TABLE organizations ADD COLUMN owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

-- Existing organizations: the earliest active admin becomes the owner. The migration role reads every organization through
-- its own policy (007) and sees one tenant's users at a time through app.current_org, as the application does.
DO $$
DECLARE o record;
BEGIN
  FOR o IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org', o.id::text, true);
    UPDATE organizations SET owner_user_id = (
      SELECT u.id FROM users u
      WHERE u.org_id = o.id AND u.role = 'org_admin' AND NOT u.disabled AND u.erased_at IS NULL AND u.erasure_requested_at IS NULL
      ORDER BY u.created_at, u.id
      LIMIT 1
    )
    WHERE id = o.id;
  END LOOP;
  PERFORM set_config('app.current_org', '', true);
END $$;

-- The application changes the owner only through the transfer call; row-level security keeps it to the caller's organization.
GRANT UPDATE (owner_user_id) ON organizations TO davra_app;
