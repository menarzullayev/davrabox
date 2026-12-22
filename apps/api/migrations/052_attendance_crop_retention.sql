-- Check-in photo retention (attendance_settings.photo_retention_days): the hourly job (src/attendance/crop-retention.job.ts) deletes
-- the encrypted face crop of every check-in older than the organization's retention days. The check-in row itself stays (it is the
-- attendance record); only its crop key fields are cleared, after the object is gone. NULL days = keep until deleted (unchanged).
GRANT UPDATE (crop_object_key, crop_wrapped_key, crop_kek_id) ON attendance_checkins TO davra_app;
-- Only rows that still hold a crop are scanned.
CREATE INDEX attendance_checkins_crop_at_idx ON attendance_checkins (org_id, at) WHERE crop_object_key IS NOT NULL;
