-- People and organisations are kept apart (owner decision 2026-12-23): an organisation is only what the platform administrator
-- opened. Before 050 anybody could open a trial "organisation" for themselves (named "<person> jamoasi" and the like). Those rows
-- still counted as organisations in the platform console. The ones nobody ever used as an organisation (no employees, no
-- departments, no attendance zones) become what they are: personal accounts, with the same limits as a new personal account
-- (100 people per meeting, no time limit). Their people, meetings and files stay as they are, and they are no longer deleted
-- when the old trial runs out.
--
-- A self-opened row is recognised by its mailbox record in trial_signups; the platform administrator's organisations have none.
-- The attendance tables have FORCE row-level security with tenant-only policies, so it is lifted for the check (as in 042).
ALTER TABLE attendance_employees NO FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_zones NO FORCE ROW LEVEL SECURITY;
ALTER TABLE departments NO FORCE ROW LEVEL SECURITY;

UPDATE organizations o SET kind = 'personal'
 WHERE o.kind = 'organization'
   AND EXISTS (SELECT 1 FROM trial_signups s WHERE s.org_id = o.id)
   AND NOT EXISTS (SELECT 1 FROM attendance_employees e WHERE e.org_id = o.id)
   AND NOT EXISTS (SELECT 1 FROM attendance_zones z WHERE z.org_id = o.id)
   AND NOT EXISTS (SELECT 1 FROM departments d WHERE d.org_id = o.id);

UPDATE org_licenses l SET trial_ends_at = NULL, seats_limit = 1, max_participants = 100, max_meeting_minutes = NULL
  FROM organizations o
 WHERE o.id = l.org_id AND o.kind = 'personal' AND l.trial_ends_at IS NOT NULL;

ALTER TABLE attendance_employees FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_zones FORCE ROW LEVEL SECURITY;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
