-- Automatic end-to-end encryption (owner decision 2026-12-24): every new meeting is encrypted without a switch, and people get
-- in with the link or the code alone. The browsers make and exchange the keys themselves; the link carries none.
--   e2ee = false                    a plain meeting (made before this, or asked for through the API)
--   e2ee = true, e2ee_auto = false  the key is in the link (made before this)
--   e2ee = true, e2ee_auto = true   automatic
ALTER TABLE meetings ADD COLUMN e2ee_auto boolean NOT NULL DEFAULT false;
ALTER TABLE meetings ADD CONSTRAINT meetings_e2ee_auto_ck CHECK (e2ee OR NOT e2ee_auto);

-- Personal rooms, and meetings nobody has entered yet, become automatic too. A meeting people already used keeps its way (its
-- chat and files were kept for a plain meeting). The policy is lifted for the owner only, inside this migration.
ALTER TABLE meetings NO FORCE ROW LEVEL SECURITY;
ALTER TABLE meeting_access NO FORCE ROW LEVEL SECURITY;
ALTER TABLE guest_sessions NO FORCE ROW LEVEL SECURITY;
UPDATE meetings m SET e2ee = true, e2ee_auto = true
 WHERE NOT m.e2ee AND m.cancelled_at IS NULL
   AND (m.personal_owner IS NOT NULL
        OR (m.ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM meeting_access a WHERE a.meeting_id = m.id)
            AND NOT EXISTS (SELECT 1 FROM guest_sessions g WHERE g.meeting_id = m.id)));
ALTER TABLE guest_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE meeting_access FORCE ROW LEVEL SECURITY;
ALTER TABLE meetings FORCE ROW LEVEL SECURITY;

-- "Encrypt my meetings" is no longer a choice.
ALTER TABLE user_settings NO FORCE ROW LEVEL SECURITY;
ALTER TABLE org_setting_defaults NO FORCE ROW LEVEL SECURITY;
DELETE FROM user_settings WHERE key = 'e2ee';
DELETE FROM org_setting_defaults WHERE key = 'e2ee';
ALTER TABLE org_setting_defaults FORCE ROW LEVEL SECURITY;
ALTER TABLE user_settings FORCE ROW LEVEL SECURITY;
