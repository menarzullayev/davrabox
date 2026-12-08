-- The admin user list shows each person's latest audited action ("last activity"): one index lookup per row.
CREATE INDEX IF NOT EXISTS audit_log_actor_time_idx ON audit_log (actor_id, created_at DESC) WHERE actor_id IS NOT NULL;
