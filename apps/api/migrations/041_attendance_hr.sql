-- Employee attendance, HR tab: department managers, applied corrections (separate from the original check-ins, which are never
-- changed) and in-app notices (unclosed days). Same tenant isolation as 039.

-- Who approves the requests of a department's employees. A department can have several managers; a person can manage several.
CREATE TABLE attendance_department_managers (
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  department_id uuid NOT NULL,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, user_id),
  FOREIGN KEY (department_id, org_id) REFERENCES departments (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_department_managers_user_idx ON attendance_department_managers (org_id, user_id);

-- A correction request carries which event is missing; its time is from_at (= to_at). The manager's note goes with the decision.
ALTER TABLE attendance_requests ADD COLUMN correction_kind text CHECK (correction_kind IN ('in', 'out'));
ALTER TABLE attendance_requests ADD COLUMN decision_note text CHECK (char_length(decision_note) <= 500);
ALTER TABLE attendance_requests ADD CONSTRAINT attendance_requests_correction_shape
  CHECK ((type = 'correction') = (correction_kind IS NOT NULL));
CREATE INDEX attendance_requests_state_idx ON attendance_requests (org_id, state, created_at DESC);

-- An approved correction, applied as its own record: the day's summary reads check-ins plus corrections. One per request.
CREATE TABLE attendance_corrections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  request_id  uuid NOT NULL,
  employee_id uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('in', 'out')),
  at          timestamptz NOT NULL,
  decided_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id),
  FOREIGN KEY (request_id) REFERENCES attendance_requests (id) ON DELETE CASCADE,
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_corrections_employee_idx ON attendance_corrections (org_id, employee_id, at);

-- In-app notices to an employee. One per employee, kind and day: the daily job can run again without notifying twice.
CREATE TABLE attendance_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('unclosed')),
  day         date NOT NULL,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, kind, day),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_notices_user_idx ON attendance_notices (org_id, user_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_department_managers','attendance_corrections','attendance_notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_%1$s ON %1$I
      USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, DELETE ON attendance_department_managers TO davra_app;
GRANT SELECT, INSERT ON attendance_corrections TO davra_app;
GRANT SELECT, INSERT ON attendance_notices TO davra_app;
GRANT UPDATE (read_at) ON attendance_notices TO davra_app;
GRANT UPDATE (decision_note) ON attendance_requests TO davra_app;
