-- Hire date (owner decision 2026-12-22, found by the attendance e2e): the day a person started working for the organization.
-- Attendance treats the days before it as "not employed yet": the timesheet leaves them blank (not "A", not counted as absent,
-- no planned hours), the person's own month history starts there and today's overview does not expect them.
-- NULL = not known, which keeps the behaviour from before this column (no cut-off). Existing people are not backfilled from
-- users.created_at: that is when the account was made (an invitation, a migration from another tool, a re-created account), not
-- when the person started, and a wrong cut-off would hide real absences. An admin sets the date in the employee form.

ALTER TABLE users ADD COLUMN hired_on date;
