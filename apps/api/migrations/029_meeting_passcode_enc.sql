-- The meeting passcode kept recoverable for the host and co-hosts (AES-256-GCM under an application key, base64), next to
-- the argon2 hash that joins are checked against. NULL for meetings created before this column, for meetings without a
-- passcode, and on deployments without a key. The API returns it only to the meeting's host and co-hosts.
ALTER TABLE meetings ADD COLUMN passcode_enc text;
