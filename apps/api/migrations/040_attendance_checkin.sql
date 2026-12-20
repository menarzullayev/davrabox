-- Employee attendance, check-in flow: server-issued single-use challenges (random head-pose sequence checked by the face
-- service) and the schedule verdict of each check-in event. Same tenant isolation as 039.

CREATE TABLE attendance_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  items       text[] NOT NULL CHECK (cardinality(items) BETWEEN 2 AND 4 AND items <@ ARRAY['front','left','right','up']),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz, -- set in the same statement that accepts the challenge: it can never be used twice
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_challenges_employee_idx ON attendance_challenges (org_id, employee_id, expires_at);

ALTER TABLE attendance_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_attendance_challenges ON attendance_challenges
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON attendance_challenges TO davra_app;
GRANT UPDATE (used_at) ON attendance_challenges TO davra_app;

-- on_time / late for an arrival; on_time / early / overtime for a departure; unscheduled when no schedule applies that day.
ALTER TABLE attendance_checkins ADD COLUMN schedule_status text CHECK (schedule_status IN ('on_time', 'late', 'early', 'overtime', 'unscheduled'));
