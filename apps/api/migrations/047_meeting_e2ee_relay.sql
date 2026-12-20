-- End-to-end encryption stage 2 (decision 185): the API relays each participant's announcement ("hello": identity, public
-- key, session id, authenticated with a key derived from the meeting link) and the sender keys each participant seals for
-- each other participant. Both are opaque to the server (it cannot forge a hello without the link, and cannot open a sealed
-- key). Only the latest per identity (hello) and per sender and recipient (key) is kept; everything goes with the meeting
-- and with the call history after 24 hours.

CREATE TABLE meeting_e2ee_hellos (
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  -- A user id, or `guest:<session id>`: the server writes the caller's own identity, never one from the body.
  identity   text NOT NULL CHECK (char_length(identity) BETWEEN 1 AND 80),
  payload    text NOT NULL CHECK (char_length(payload) BETWEEN 1 AND 2048),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, identity)
);
CREATE INDEX meeting_e2ee_hellos_updated_idx ON meeting_e2ee_hellos (updated_at);

CREATE TABLE meeting_e2ee_keys (
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id    uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  from_identity text NOT NULL CHECK (char_length(from_identity) BETWEEN 1 AND 80),
  to_identity   text NOT NULL CHECK (char_length(to_identity) BETWEEN 1 AND 80),
  payload       text NOT NULL CHECK (char_length(payload) BETWEEN 1 AND 2048),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, from_identity, to_identity)
);
CREATE INDEX meeting_e2ee_keys_to_idx ON meeting_e2ee_keys (meeting_id, to_identity);
CREATE INDEX meeting_e2ee_keys_updated_idx ON meeting_e2ee_keys (updated_at);

ALTER TABLE meeting_e2ee_hellos ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_e2ee_hellos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_meeting_e2ee_hellos ON meeting_e2ee_hellos
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
ALTER TABLE meeting_e2ee_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_e2ee_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_meeting_e2ee_keys ON meeting_e2ee_keys
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_e2ee_hellos TO davra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_e2ee_keys TO davra_app;

-- The hourly history job also removes relay rows older than the cutoff.
CREATE OR REPLACE FUNCTION meeting_history_purge(p_cutoff timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer; p integer; h integer; k integer;
BEGIN
  DELETE FROM meeting_history WHERE created_at < p_cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM meeting_polls WHERE created_at < p_cutoff;
  GET DIAGNOSTICS p = ROW_COUNT;
  DELETE FROM meeting_e2ee_hellos WHERE updated_at < p_cutoff;
  GET DIAGNOSTICS h = ROW_COUNT;
  DELETE FROM meeting_e2ee_keys WHERE updated_at < p_cutoff;
  GET DIAGNOSTICS k = ROW_COUNT;
  RETURN n + p + h + k;
END $$;
