-- Attendance phase 3, wave 2: leave balances. The balance rule lives on the absence type (admin-editable); the balance itself is
-- an append-only ledger per employee and type (accrual, deduction from an approved request, manual adjustment, expiry at year
-- rollover): the balance is the sum of the ledger. Calendar year = balance year.

ALTER TABLE attendance_absence_types
  ADD COLUMN tracks_balance    boolean NOT NULL DEFAULT false,
  ADD COLUMN quota_days        numeric(6,2) NOT NULL DEFAULT 0 CHECK (quota_days BETWEEN 0 AND 366),
  -- calendar = every day of the request except holidays; working = only the employee's working days (day plan), no holidays.
  ADD COLUMN unit              text NOT NULL DEFAULT 'calendar' CHECK (unit IN ('calendar', 'working')),
  -- monthly = quota / 12 at the start of each month; upfront = the whole year's quota on 1 January.
  ADD COLUMN accrual           text NOT NULL DEFAULT 'monthly' CHECK (accrual IN ('monthly', 'upfront')),
  -- Most unused days that move into the next year: 0 = none, NULL = unlimited.
  ADD COLUMN carry_over_cap    numeric(6,2) CHECK (carry_over_cap >= 0 AND carry_over_cap <= 366),
  -- First year that accrues (the year tracking was switched on); earlier years are never back-filled.
  ADD COLUMN balance_from_year integer CHECK (balance_from_year BETWEEN 2000 AND 2100);
ALTER TABLE attendance_absence_types ALTER COLUMN carry_over_cap SET DEFAULT 0;

-- The day the employee's leave accrual starts (hiring date); NULL = the day the employee was added.
ALTER TABLE attendance_employees ADD COLUMN hired_on date;

CREATE TABLE attendance_balance_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id     uuid NOT NULL,
  absence_type_id uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('accrual', 'deduction', 'adjustment', 'expiry')),
  -- Signed days: accrual > 0, deduction < 0 (or 0), expiry < 0, adjustment either sign but not 0.
  days            numeric(7,2) NOT NULL,
  year            integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  -- Idempotency key of the automatic kinds: 'YYYY-MM' (monthly accrual), 'YYYY' (upfront accrual, expiry of that year).
  period          text,
  request_id      uuid,
  note            text CHECK (char_length(note) <= 500),
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind IN ('accrual', 'expiry')) = (period IS NOT NULL)),
  CHECK ((kind = 'deduction') = (request_id IS NOT NULL)),
  CHECK (kind <> 'adjustment' OR (days <> 0 AND note IS NOT NULL AND char_length(note) >= 1)),
  CHECK (kind <> 'accrual' OR days > 0),
  CHECK (kind <> 'deduction' OR days <= 0),
  CHECK (kind <> 'expiry' OR days < 0),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (absence_type_id, org_id) REFERENCES attendance_absence_types (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (request_id) REFERENCES attendance_requests (id) ON DELETE CASCADE
);
CREATE INDEX attendance_balance_entries_idx ON attendance_balance_entries (org_id, employee_id, absence_type_id, year);
-- No double accrual or expiry, and one deduction per request, however many readers race.
CREATE UNIQUE INDEX attendance_balance_entries_auto_uq ON attendance_balance_entries (employee_id, absence_type_id, kind, period) WHERE period IS NOT NULL;
CREATE UNIQUE INDEX attendance_balance_entries_request_uq ON attendance_balance_entries (request_id) WHERE kind = 'deduction';

ALTER TABLE attendance_balance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_balance_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_attendance_balance_entries ON attendance_balance_entries
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT ON attendance_balance_entries TO davra_app;
