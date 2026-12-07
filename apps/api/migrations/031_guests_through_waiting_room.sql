-- Guests (people without an account) never get straight into a meeting any more (owner decision 2026-12-07): an organization
-- that let guests in directly ('open') moves to 'waiting_room', where the host admits each guest. A new organization still
-- starts with guests off. An admin can choose 'off' or, deliberately, 'open' again in the admin panel.

UPDATE org_policies SET guest_policy = 'waiting_room', updated_at = now() WHERE guest_policy = 'open';

-- Meetings still ahead that let guests straight in follow the same rule (a meeting is never looser than its organization).
UPDATE meetings SET guest_mode = 'waiting_room'
 WHERE guest_mode = 'open' AND personal_owner IS NULL AND ended_at IS NULL AND cancelled_at IS NULL;
