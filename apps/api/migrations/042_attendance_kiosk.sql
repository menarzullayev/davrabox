-- Employee attendance, phase 2: no accountless employees (decision 166), the office kiosk (167) and the computer check-in IP allowlist.
-- Same tenant isolation as 039 on every new table; the two public kiosk entry points (pair, token lookup) are narrow SECURITY DEFINER
-- functions because a kiosk has no tenant context before its token is resolved (same pattern as invite_claim).

-- BEGIN legacy-accountless
-- Phase 1 allowed employees without an account. They stay for history (their check-ins are never deleted) but can no longer check in,
-- be identified at a kiosk or be reactivated. The table owner is subject to FORCE row-level security and no tenant is set here, so
-- the switch is lifted for the one statement.
ALTER TABLE attendance_employees NO FORCE ROW LEVEL SECURITY;
UPDATE attendance_employees SET active = false WHERE user_id IS NULL AND active;
ALTER TABLE attendance_employees FORCE ROW LEVEL SECURITY;
-- Not NOT VALID: the update above leaves no violating row, so the constraint is checked on all rows at once and from now on a row
-- without a user can only exist inactive (a legacy one); an active employee always has an account.
ALTER TABLE attendance_employees ADD CONSTRAINT attendance_employees_account_required CHECK (user_id IS NOT NULL OR NOT active);
-- END legacy-accountless

-- Public IPs/networks of the office from which a computer check-in is accepted (empty = none, so computer check-in stays refused).
ALTER TABLE attendance_settings ADD COLUMN office_cidrs cidr[] NOT NULL DEFAULT '{}' CHECK (cardinality(office_cidrs) <= 50);

CREATE TABLE attendance_kiosks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  zone_id            uuid NOT NULL,
  -- sha256 hex of the one-time pairing code; cleared when the kiosk pairs, so a code works once.
  pairing_code_hash  text CHECK (pairing_code_hash ~ '^[0-9a-f]{64}$'),
  pairing_expires_at timestamptz NOT NULL,
  paired_at          timestamptz,
  -- sha256 hex of the kiosk's bearer token (random, 256 bits: a fast hash is enough); the token itself is never stored.
  token_hash         text CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  revoked_at         timestamptz,
  last_seen_at       timestamptz,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CHECK ((paired_at IS NULL) = (token_hash IS NULL)),
  FOREIGN KEY (zone_id, org_id) REFERENCES attendance_zones (id, org_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX attendance_kiosks_code_uq ON attendance_kiosks (pairing_code_hash) WHERE pairing_code_hash IS NOT NULL;
CREATE UNIQUE INDEX attendance_kiosks_token_uq ON attendance_kiosks (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX attendance_kiosks_org_idx ON attendance_kiosks (org_id, created_at DESC);

-- A kiosk's challenge belongs to the kiosk, not to a person: the person is identified afterwards.
ALTER TABLE attendance_challenges ALTER COLUMN employee_id DROP NOT NULL;
ALTER TABLE attendance_challenges ADD COLUMN kiosk_id uuid;
ALTER TABLE attendance_challenges ADD CONSTRAINT attendance_challenges_kiosk_fk FOREIGN KEY (kiosk_id, org_id) REFERENCES attendance_kiosks (id, org_id) ON DELETE CASCADE;
ALTER TABLE attendance_challenges ADD CONSTRAINT attendance_challenges_owner CHECK ((employee_id IS NULL) <> (kiosk_id IS NULL));
CREATE INDEX attendance_challenges_kiosk_idx ON attendance_challenges (org_id, kiosk_id, expires_at);

-- "Is this you?": the face service was not sure, the kiosk showed 2 names. The frames are not kept; only their hash, so the pick
-- is verified on the very same frames re-sent by the kiosk. Single use, 60 s.
CREATE TABLE attendance_kiosk_confirmations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kiosk_id        uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('in', 'out')),
  candidate_ids   uuid[] NOT NULL CHECK (cardinality(candidate_ids) BETWEEN 1 AND 3),
  challenge_items text[] NOT NULL,
  frames_sha256   text NOT NULL CHECK (frames_sha256 ~ '^[0-9a-f]{64}$'),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (kiosk_id, org_id) REFERENCES attendance_kiosks (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_kiosk_confirmations_idx ON attendance_kiosk_confirmations (org_id, kiosk_id, expires_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_kiosks','attendance_kiosk_confirmations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_%1$s ON %1$I
      USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, DELETE ON attendance_kiosks TO davra_app;
GRANT UPDATE (revoked_at) ON attendance_kiosks TO davra_app;
GRANT SELECT, INSERT, DELETE ON attendance_kiosk_confirmations TO davra_app;
GRANT UPDATE (used_at) ON attendance_kiosk_confirmations TO davra_app;

-- Pairing: marks the code used and stores the token hash in one statement, so two devices cannot both win. Nothing for a used,
-- expired or revoked code.
CREATE FUNCTION kiosk_pair(p_code_hash text, p_token_hash text) RETURNS TABLE (id uuid, org_id uuid, zone_id uuid, name text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE attendance_kiosks k SET token_hash = p_token_hash, paired_at = now(), pairing_code_hash = NULL, last_seen_at = now()
   WHERE k.pairing_code_hash = p_code_hash AND k.paired_at IS NULL AND k.revoked_at IS NULL AND k.pairing_expires_at > now()
  RETURNING k.id, k.org_id, k.zone_id, k.name;
$$;

-- Token lookup for the kiosk guard; refreshes last_seen_at at most once a minute. A revoked kiosk is returned flagged, never refreshed.
CREATE FUNCTION kiosk_lookup(p_token_hash text) RETURNS TABLE (id uuid, org_id uuid, zone_id uuid, name text, revoked boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  UPDATE attendance_kiosks k SET last_seen_at = now()
   WHERE k.token_hash = p_token_hash AND k.revoked_at IS NULL AND (k.last_seen_at IS NULL OR k.last_seen_at < now() - interval '1 minute');
  RETURN QUERY SELECT k.id, k.org_id, k.zone_id, k.name, k.revoked_at IS NOT NULL FROM attendance_kiosks k WHERE k.token_hash = p_token_hash;
END $$;

REVOKE ALL ON FUNCTION kiosk_pair(text, text), kiosk_lookup(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION kiosk_pair(text, text), kiosk_lookup(text) TO davra_app;
