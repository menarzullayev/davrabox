-- Attendance phase 3, wave 1: shifts. Org-level shift types, rotating patterns, their assignment to employees, day overrides, a
-- holiday calendar, per-month publication of the roster and a log of changes made after publication. Every table: org_id, FORCE
-- row-level security, the same tenant policy as the other attendance tables.

-- Per-organization shift settings: the night-hours window (for night-minute totals) and the check-in window around a shift.
-- holiday_years = the years whose fixed public holidays were already added to attendance_holidays (done once per year, lazily).
CREATE TABLE attendance_shift_settings (
  org_id             uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  night_start        text NOT NULL DEFAULT '22:00' CHECK (night_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  night_end          text NOT NULL DEFAULT '06:00' CHECK (night_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  checkin_before_min integer NOT NULL DEFAULT 120 CHECK (checkin_before_min BETWEEN 0 AND 720),
  checkin_after_min  integer NOT NULL DEFAULT 240 CHECK (checkin_after_min BETWEEN 0 AND 720),
  holiday_years      integer[] NOT NULL DEFAULT '{}',
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- end_time <= start_time means the shift crosses midnight (a night shift belongs to the day it starts); equal = 24 hours.
CREATE TABLE attendance_shift_types (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  start_time    text NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time      text NOT NULL CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  break_minutes integer NOT NULL DEFAULT 0 CHECK (break_minutes BETWEEN 0 AND 600),
  grace_minutes integer NOT NULL DEFAULT 0 CHECK (grace_minutes BETWEEN 0 AND 240),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);
CREATE UNIQUE INDEX attendance_shift_types_org_name_uq ON attendance_shift_types (org_id, lower(name));

CREATE TABLE attendance_shift_patterns (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  cycle_days integer NOT NULL CHECK (cycle_days BETWEEN 1 AND 62),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);
CREATE UNIQUE INDEX attendance_shift_patterns_org_name_uq ON attendance_shift_patterns (org_id, lower(name));

-- One row per day of the cycle (0 .. cycle_days - 1); shift_type_id NULL = day off. A shift type in use cannot be deleted.
CREATE TABLE attendance_shift_pattern_days (
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  pattern_id    uuid NOT NULL,
  day_index     integer NOT NULL CHECK (day_index BETWEEN 0 AND 61),
  shift_type_id uuid,
  PRIMARY KEY (pattern_id, day_index),
  FOREIGN KEY (pattern_id, org_id) REFERENCES attendance_shift_patterns (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (shift_type_id, org_id) REFERENCES attendance_shift_types (id, org_id) ON DELETE RESTRICT
);

-- A pattern assigned to an employee from start_date (day 0 of the cycle) until end_date (NULL = open). Overlaps are refused by the API.
CREATE TABLE attendance_shift_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  pattern_id  uuid NOT NULL,
  start_date  date NOT NULL,
  end_date    date,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CHECK (end_date IS NULL OR end_date >= start_date),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (pattern_id, org_id) REFERENCES attendance_shift_patterns (id, org_id) ON DELETE RESTRICT
);
CREATE INDEX attendance_shift_assignments_employee_idx ON attendance_shift_assignments (org_id, employee_id, start_date);

-- One employee and day set to a shift type, or to a day off (shift_type_id NULL); beats any pattern.
CREATE TABLE attendance_shift_overrides (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id   uuid NOT NULL,
  day           date NOT NULL,
  shift_type_id uuid,
  set_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  UNIQUE (employee_id, day),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (shift_type_id, org_id) REFERENCES attendance_shift_types (id, org_id) ON DELETE RESTRICT
);
CREATE INDEX attendance_shift_overrides_day_idx ON attendance_shift_overrides (org_id, day);

-- A month whose roster is published for one department (department_id NULL = employees without a department); only published
-- months affect employees (status, notices, timesheets). NULL counts as a value in the unique key (PostgreSQL 15+).
CREATE TABLE attendance_roster_months (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  month         text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  department_id uuid,
  published_at  timestamptz NOT NULL DEFAULT now(),
  published_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE NULLS NOT DISTINCT (org_id, month, department_id),
  FOREIGN KEY (department_id, org_id) REFERENCES departments (id, org_id) ON DELETE CASCADE
);

-- Changes made to a month after it was published for the employee's department (they apply at once). employee_id NULL = an
-- organization-wide change (a shift type or pattern was edited): one row per month that is published for any department; wave 2
-- recomputes who is affected. The employee notices of wave 2 read this and set notified_at.
CREATE TABLE attendance_roster_changes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  month       text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  employee_id uuid,
  kind        text NOT NULL CHECK (kind IN ('assignment', 'override', 'pattern', 'shift_type')),
  action      text NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  detail      text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 300),
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_roster_changes_idx ON attendance_roster_changes (org_id, month, at);

CREATE TABLE attendance_holidays (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day        date NOT NULL,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  kind       text NOT NULL CHECK (kind IN ('holiday', 'transferred_day_off', 'working_day')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, day)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance_shift_settings','attendance_shift_types','attendance_shift_patterns','attendance_shift_pattern_days',
    'attendance_shift_assignments','attendance_shift_overrides','attendance_roster_months','attendance_roster_changes','attendance_holidays'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_%1$s ON %1$I
      USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON attendance_shift_settings TO davra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON attendance_shift_types, attendance_shift_patterns, attendance_shift_pattern_days, attendance_shift_assignments,
  attendance_shift_overrides, attendance_roster_months, attendance_holidays TO davra_app;
GRANT SELECT, INSERT ON attendance_roster_changes TO davra_app;
GRANT UPDATE (notified_at) ON attendance_roster_changes TO davra_app;
