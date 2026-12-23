-- The organisation's own working hours (owner decision 2026-12-23): the schedule of everyone who has neither a schedule of their own
-- nor one from their department. The administrator chooses it. Deleting the schedule clears the choice.
ALTER TABLE attendance_settings ADD COLUMN default_schedule_id uuid REFERENCES attendance_schedules(id) ON DELETE SET NULL;
