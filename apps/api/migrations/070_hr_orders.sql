-- The register of HR orders (hiring, leaving, transfer, leave, business trip, reward, reprimand), owner request 2026-12-25.
-- An order is never edited or deleted: a wrong one is cancelled and stays in the register under its number.
--
-- request_id: an order that puts days into the timesheet (leave, business trip) makes an approved absence; cancelling the order
-- withdraws it. balance_days: what it changed in the leave balance, given back when the order is cancelled.
CREATE TABLE hr_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  number          text NOT NULL CHECK (char_length(number) BETWEEN 1 AND 30),
  order_date      date NOT NULL,
  year            integer GENERATED ALWAYS AS (extract(year FROM order_date)::integer) STORED,
  kind            text NOT NULL CHECK (kind IN ('hire', 'dismiss', 'transfer', 'leave', 'trip', 'reward', 'reprimand', 'other')),
  employee_id     uuid,
  starts_on       date,
  ends_on         date,
  body            text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  absence_type_id uuid,
  request_id      uuid,
  balance_days    numeric(7,2) NOT NULL DEFAULT 0,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  cancelled_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at    timestamptz,
  CHECK (ends_on IS NULL OR (starts_on IS NOT NULL AND ends_on >= starts_on)),
  FOREIGN KEY (employee_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE SET NULL (employee_id),
  FOREIGN KEY (absence_type_id, org_id) REFERENCES attendance_absence_types (id, org_id) ON DELETE SET NULL (absence_type_id)
);
-- A number is used once a year, a cancelled order's too.
CREATE UNIQUE INDEX hr_orders_number_uq ON hr_orders (org_id, year, lower(number));
CREATE INDEX hr_orders_employee_idx ON hr_orders (org_id, employee_id);

ALTER TABLE hr_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_orders
  USING (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT ON hr_orders TO davra_app;
-- Only cancelling, and blanking the text when a person is erased.
GRANT UPDATE (cancelled_by, cancelled_at, body) ON hr_orders TO davra_app;
