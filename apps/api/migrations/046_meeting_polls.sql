-- Call polls held by the server: the poll and every ballot live here, so a reload of anyone, or a new lead manager, shows the
-- same result. `def` is the opaque definition (question, options as JSON in a plain meeting, ciphertext made in the browser in
-- an end-to-end encrypted one: the server never parses it); the server only needs the option count and the multi / anon flags
-- to validate and count ballots and to know whether names may be given out. Kept like the call history (24 hours, same job)
-- and deleted with the meeting.

CREATE TABLE meeting_polls (
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id   uuid NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  poll_id      text NOT NULL CHECK (poll_id ~ '^[a-z0-9-]{6,40}$'),
  def          text NOT NULL CHECK (char_length(def) BETWEEN 1 AND 16384),
  option_count smallint NOT NULL CHECK (option_count BETWEEN 2 AND 10),
  multi        boolean NOT NULL,
  anon         boolean NOT NULL,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz,
  PRIMARY KEY (meeting_id, poll_id)
);
CREATE INDEX meeting_polls_created_idx ON meeting_polls (created_at);

CREATE TABLE meeting_poll_ballots (
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL,
  poll_id    text NOT NULL,
  -- A user id, or `guest:<session id>`: one ballot per identity.
  voter      text NOT NULL CHECK (char_length(voter) BETWEEN 1 AND 80),
  choices    smallint[] NOT NULL CHECK (cardinality(choices) BETWEEN 1 AND 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, poll_id, voter),
  FOREIGN KEY (meeting_id, poll_id) REFERENCES meeting_polls (meeting_id, poll_id) ON DELETE CASCADE
);
CREATE INDEX meeting_poll_ballots_voter_idx ON meeting_poll_ballots (voter);

ALTER TABLE meeting_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_polls FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_meeting_polls ON meeting_polls
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
ALTER TABLE meeting_poll_ballots ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_poll_ballots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_meeting_poll_ballots ON meeting_poll_ballots
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON meeting_polls TO davra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON meeting_poll_ballots TO davra_app;

-- The hourly history job also removes polls (and, by cascade, their ballots) older than the cutoff.
CREATE OR REPLACE FUNCTION meeting_history_purge(p_cutoff timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer; p integer;
BEGIN
  DELETE FROM meeting_history WHERE created_at < p_cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM meeting_polls WHERE created_at < p_cutoff;
  GET DIAGNOSTICS p = ROW_COUNT;
  RETURN n + p;
END $$;
