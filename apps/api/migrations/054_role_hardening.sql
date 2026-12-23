-- Role and tenant hardening (audit of 2026-12-23).

-- 1. A suspended organisation is closed on every door, not only for signed-in people: kiosks, API keys, invitations, the switcher.
CREATE OR REPLACE FUNCTION user_memberships(p_sub text)
RETURNS TABLE (org_id uuid, slug text, name text, role text, disabled boolean, kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, o.slug, o.name, u.role, u.disabled, o.kind
  FROM users u JOIN organizations o ON o.id = u.org_id
  WHERE u.external_sub = p_sub AND o.suspended_at IS NULL
  ORDER BY u.created_at, o.slug
$$;

CREATE OR REPLACE FUNCTION kiosk_pair(p_code_hash text, p_token_hash text) RETURNS TABLE (id uuid, org_id uuid, zone_id uuid, name text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE attendance_kiosks k SET token_hash = p_token_hash, paired_at = now(), pairing_code_hash = NULL, last_seen_at = now()
   WHERE k.pairing_code_hash = p_code_hash AND k.paired_at IS NULL AND k.revoked_at IS NULL AND k.pairing_expires_at > now()
     AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = k.org_id AND o.suspended_at IS NULL)
  RETURNING k.id, k.org_id, k.zone_id, k.name;
$$;

-- `suspended` is told apart from `revoked`: a kiosk of a suspended organisation keeps its pairing and works again afterwards.
DROP FUNCTION kiosk_lookup(text);
CREATE FUNCTION kiosk_lookup(p_token_hash text) RETURNS TABLE (id uuid, org_id uuid, zone_id uuid, name text, revoked boolean, suspended boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  UPDATE attendance_kiosks k SET last_seen_at = now()
   WHERE k.token_hash = p_token_hash AND k.revoked_at IS NULL AND (k.last_seen_at IS NULL OR k.last_seen_at < now() - interval '1 minute');
  RETURN QUERY SELECT k.id, k.org_id, k.zone_id, k.name, k.revoked_at IS NOT NULL, o.suspended_at IS NOT NULL
    FROM attendance_kiosks k JOIN organizations o ON o.id = k.org_id WHERE k.token_hash = p_token_hash;
END $$;
REVOKE ALL ON FUNCTION kiosk_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kiosk_lookup(text) TO davra_app;

-- 2. An API key carries an administrator's rights: it also stops when its owner is no longer an administrator.
CREATE OR REPLACE FUNCTION api_key_lookup(p_prefix text)
RETURNS TABLE (key_id uuid, org_id uuid, secret_hash bytea, scopes text[], revoked boolean, created_by uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.id, k.org_id, k.secret_hash, k.scopes, (k.revoked_at IS NOT NULL OR u.disabled OR u.role <> 'org_admin' OR o.suspended_at IS NOT NULL), k.created_by
    FROM api_keys k JOIN users u ON u.id = k.created_by JOIN organizations o ON o.id = k.org_id WHERE k.prefix = p_prefix
$$;

CREATE OR REPLACE FUNCTION invite_peek(p_hash text) RETURNS TABLE (org_name text, email text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.name, i.email, i.expires_at
    FROM org_invitations i JOIN organizations o ON o.id = i.org_id
   WHERE i.token_hash = p_hash AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() AND o.suspended_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION invite_claim(p_hash text) RETURNS TABLE (id uuid, org_id uuid, org_slug text, email text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE org_invitations i SET accepted_at = now()
   WHERE i.token_hash = p_hash AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
     AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = i.org_id AND o.suspended_at IS NULL)
  RETURNING i.id, i.org_id, (SELECT o.slug FROM organizations o WHERE o.id = i.org_id), i.email;
$$;

-- 3. The sign-in account is one for all organisations. Tells whether it is also used in another one (yes or no, not which).
CREATE FUNCTION account_used_elsewhere(p_sub text, p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM users u WHERE u.external_sub = p_sub AND u.org_id <> p_org AND NOT u.disabled AND u.erased_at IS NULL)
$$;
REVOKE ALL ON FUNCTION account_used_elsewhere(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION account_used_elsewhere(text, uuid) TO davra_app;

-- 4. Erasing a person takes the face photos, positions and devices out of their attendance; the working hours stay without a name.
GRANT UPDATE (lat, lng, accuracy_m, distance_m, face_score, device, client_ip) ON attendance_checkins TO davra_app;
GRANT UPDATE (reason) ON attendance_requests TO davra_app;

-- 5. Customer-held keys: the re-wrap also moves the attendance photos.
GRANT UPDATE (wrapped_key, kek_id, embedding_wrapped_key) ON attendance_photos TO davra_app;

-- 6. Personal accounts (owner decision 2026-12-23, "no limits"): no meeting length limit; 100 people, what the server carries.
-- (The table owner is subject to FORCE row-level security and no tenant is set here: lifted for the one statement, as in 042.)
ALTER TABLE org_licenses NO FORCE ROW LEVEL SECURITY;
UPDATE org_licenses l SET max_meeting_minutes = NULL, max_participants = GREATEST(l.max_participants, 100)
  FROM organizations o WHERE o.id = l.org_id AND o.kind = 'personal';
ALTER TABLE org_licenses FORCE ROW LEVEL SECURITY;
