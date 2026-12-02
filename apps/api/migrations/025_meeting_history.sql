-- Call history that survives a reload (owner decisions 74-77, 2026-12-02): chat, polls, Q&A and whiteboard events.
-- Kept 24 hours (hourly purge job). "Everyone" items are read by everyone in the meeting, private items only by the sender
-- and the recipient. In end-to-end encrypted meetings `payload` is ciphertext made in the browser (enc = true): the server
-- never sees the content and cannot replay it.

CREATE TABLE meeting_history (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigint GENERATED ALWAYS AS IDENTITY,
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('chat', 'private', 'activity', 'board')),
  sender     text NOT NULL CHECK (char_length(sender) BETWEEN 1 AND 80),
  recipient  text CHECK (recipient IS NULL OR char_length(recipient) BETWEEN 1 AND 80),
  enc        boolean NOT NULL DEFAULT false,
  payload    text NOT NULL CHECK (char_length(payload) BETWEEN 1 AND 131072),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'private') = (recipient IS NOT NULL))
);
CREATE INDEX meeting_history_meeting_idx ON meeting_history (meeting_id, seq);
CREATE INDEX meeting_history_created_idx ON meeting_history (created_at);

ALTER TABLE meeting_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_meeting_history ON meeting_history
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT ON meeting_history TO davra_app;

-- The hourly job has no tenant: it deletes by age only (reveals nothing).
CREATE FUNCTION meeting_history_purge(p_cutoff timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  DELETE FROM meeting_history WHERE created_at < p_cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION meeting_history_purge(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION meeting_history_purge(timestamptz) TO davra_app;
