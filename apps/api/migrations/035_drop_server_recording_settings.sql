-- Recordings are made in the recorder's browser and saved on their computer (owner decision 2026-12-15); the server
-- records nothing any more. Two settings of the "Recording" group served only the server recorder and are removed from
-- the catalog: autoRecord (a browser recording needs the recorder to start it and choose where the file goes, so it cannot
-- start by itself) and confirmRecording (a browser recording always asks first). Their stored values go too, for people
-- and organization defaults alike. "Who may record" stays (it now decides local recording); the retention days stay for
-- the recordings stored before the change.

DELETE FROM user_settings        WHERE key IN ('autoRecord', 'confirmRecording');
DELETE FROM org_setting_defaults WHERE key IN ('autoRecord', 'confirmRecording');

-- A server recording that never finished can no longer finish (nothing polls Egress any more). Marking it failed lets the
-- host delete it and lets retention remove the row with any plaintext staging file it left behind.
UPDATE recordings
   SET status = 'failed', ended_at = coalesce(ended_at, now()), updated_at = now()
 WHERE status IN ('starting', 'active', 'stopping', 'processing');
