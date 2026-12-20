-- Attendance phase 3, wave 2 (roster): shift swaps between colleagues, and in-app notices for roster changes and swaps.

-- A swap: on each of the two days (they may be the same day) the requester and the partner exchange their planned shifts.
-- The requester gives the shift of requester_day and takes the one of partner_day (the partner the other way round).
-- Path: pending_partner -> (partner accepts) pending_manager -> (the department manager or an administrator approves) approved.
-- Other ends: declined (partner), rejected (manager), cancelled (requester), expired (a day passed before it was approved).
CREATE TABLE attendance_shift_swaps (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requester_id   uuid NOT NULL,
  partner_id     uuid NOT NULL,
  requester_day  date NOT NULL,
  partner_day    date NOT NULL,
  reason         text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 500),
  state          text NOT NULL DEFAULT 'pending_partner' CHECK (state IN ('pending_partner', 'pending_manager', 'approved', 'declined', 'rejected', 'cancelled', 'expired')),
  partner_at     timestamptz,
  decided_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at     timestamptz,
  decision_note  text NOT NULL DEFAULT '' CHECK (char_length(decision_note) <= 500),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id),
  CHECK (requester_id <> partner_id),
  FOREIGN KEY (requester_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (partner_id, org_id) REFERENCES attendance_employees (id, org_id) ON DELETE CASCADE
);
CREATE INDEX attendance_shift_swaps_requester_idx ON attendance_shift_swaps (org_id, requester_id, created_at DESC);
CREATE INDEX attendance_shift_swaps_partner_idx ON attendance_shift_swaps (org_id, partner_id, created_at DESC);
-- The same exchange cannot be open twice.
CREATE UNIQUE INDEX attendance_shift_swaps_open_uq ON attendance_shift_swaps (requester_id, partner_id, requester_day, partner_day) WHERE state IN ('pending_partner', 'pending_manager');

ALTER TABLE attendance_shift_swaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_shift_swaps FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_attendance_shift_swaps ON attendance_shift_swaps
  USING      (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  WITH CHECK (org_id = nullif(current_setting('app.current_org', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON attendance_shift_swaps TO davra_app;

-- Which shift type or pattern an organization-wide change was about, so the notice job can find the employees who use it.
-- NULL for rows written before this column existed (the job then notifies everyone with a planned day in that month).
ALTER TABLE attendance_roster_changes ADD COLUMN ref_id uuid;

-- New notice kinds: a change to a published roster, and the outcome of a shift swap (day = the swapped day). The unique key
-- (employee_id, kind, day) stays: roster-change notices use the day the job found the change, so one notice a day per employee
-- (a later change the same day marks it unread again); swap notices are one per swapped day.
ALTER TABLE attendance_notices DROP CONSTRAINT attendance_notices_kind_check;
ALTER TABLE attendance_notices ADD CONSTRAINT attendance_notices_kind_check CHECK (kind IN ('unclosed', 'roster_change', 'swap'));
