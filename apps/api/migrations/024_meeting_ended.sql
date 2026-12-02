-- "End meeting" closes the link (owner decision 62, 2026-12-02): people other than the host side can no longer join an ended
-- meeting; the host (or an org admin) joining again reopens it. Personal rooms are never marked ended (their code is permanent).
ALTER TABLE meetings ADD COLUMN ended_at timestamptz;
