-- Shifts, swaps and leave types (review of 2026-12-24, part G).

-- An employee who moved to another department lost the shifts of the months published for the old one, also the days already
-- worked. The table remembers until which day somebody belonged to a department; the day of the move is the first one in the new.
CREATE TABLE attendance_department_moves (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id   uuid NOT NULL,
  department_id uuid NOT NULL,
  until         date NOT NULL,
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (department_id, org_id) REFERENCES departments (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_department_moves_idx ON attendance_department_moves (org_id, employee_id, until);
ALTER TABLE attendance_department_moves ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_department_moves FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_attendance_department_moves ON attendance_department_moves
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT ON attendance_department_moves TO davra_app;

CREATE FUNCTION attendance_keep_department_move() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- A department that is being deleted takes its published months with it: nothing to remember.
  INSERT INTO attendance_department_moves (org_id, employee_id, department_id, until)
  SELECT OLD.org_id, OLD.id, d.id, (now() AT TIME ZONE 'Asia/Tashkent')::date FROM departments d WHERE d.id = OLD.department_id AND d.org_id = OLD.org_id;
  RETURN NULL;
END $$;
CREATE TRIGGER attendance_employees_department_move AFTER UPDATE OF department_id ON attendance_employees
  FOR EACH ROW WHEN (OLD.department_id IS NOT NULL AND OLD.department_id IS DISTINCT FROM NEW.department_id) EXECUTE FUNCTION attendance_keep_department_move();

-- The shifts the two colleagues agreed on; approval used to give whatever was planned by then. NULL = asked before this column.
ALTER TABLE attendance_shift_swaps ADD COLUMN agreed jsonb;
-- The colleague asked for a swap, and the requester whose swap was refused, now get a notice too.
ALTER TABLE attendance_notices DROP CONSTRAINT attendance_notices_kind_check;
ALTER TABLE attendance_notices ADD CONSTRAINT attendance_notices_kind_check CHECK (kind IN ('unclosed', 'roster_change', 'swap', 'swap_request', 'swap_refused'));

-- Deleting a leave type deleted its whole balance history. One that was used is archived instead: gone from every list, kept in the past.
ALTER TABLE attendance_absence_types ADD COLUMN archived boolean NOT NULL DEFAULT false;
DROP INDEX attendance_absence_types_org_name_uq;
CREATE UNIQUE INDEX attendance_absence_types_org_name_uq ON attendance_absence_types (org_id, lower(name)) WHERE NOT archived;
