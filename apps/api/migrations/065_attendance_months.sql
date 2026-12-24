-- A closed month: its timesheet is kept as it was, whatever changes later in schedules, shifts, departments or requests.
CREATE TABLE attendance_closed_months (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  sheet jsonb NOT NULL,
  PRIMARY KEY (org_id, month)
);
ALTER TABLE attendance_closed_months ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_closed_months FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attendance_closed_months
  USING (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_closed_months TO davra_app;

-- Fingerprints (SHA-256) of the pictures sent with check-ins from the app: a camera never gives the same bytes twice, so a
-- picture that was sent before is a recording of an earlier check-in.
CREATE TABLE attendance_frame_hashes (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  sha256 bytea NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, sha256)
);
CREATE INDEX attendance_frame_hashes_seen_idx ON attendance_frame_hashes (org_id, seen_at);
ALTER TABLE attendance_frame_hashes ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_frame_hashes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attendance_frame_hashes
  USING (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON attendance_frame_hashes TO davra_app;
