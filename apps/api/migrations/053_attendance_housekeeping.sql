-- Keeping the database small: the hourly retention job (src/privacy/retention.job.ts) deletes reminders older than 180 days.
GRANT DELETE ON attendance_notices TO davra_app;
