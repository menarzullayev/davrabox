-- Attendance and erasure, review of 2026-12-25.

-- 1. An approved absence can be taken back, and the employee can withdraw a request nobody has answered. "withdrawn" is not a refusal.
ALTER TABLE attendance_requests DROP CONSTRAINT attendance_requests_state_check;
ALTER TABLE attendance_requests ADD CONSTRAINT attendance_requests_state_check CHECK (state IN ('pending', 'approved', 'rejected', 'withdrawn'));

-- 2. Somebody who comes back after a break: the days between the last working day and the return were counted as absences.
-- [{"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}], both ends inside the break. Kept by the trigger that keeps ended_on.
ALTER TABLE attendance_employees ADD COLUMN breaks jsonb NOT NULL DEFAULT '[]';
CREATE OR REPLACE FUNCTION attendance_keep_ended_on() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v_back date := (now() AT TIME ZONE 'Asia/Tashkent')::date - 1;
BEGIN
  IF NEW.active AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.disabled) THEN
    IF OLD.ended_on IS NOT NULL AND OLD.ended_on < v_back THEN
      NEW.breaks := NEW.breaks || jsonb_build_array(jsonb_build_object('from', (OLD.ended_on + 1)::text, 'to', v_back::text));
    END IF;
    NEW.ended_on := NULL;
  ELSIF NEW.ended_on IS NULL THEN
    NEW.ended_on := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  END IF;
  RETURN NEW;
END $$;

-- 3. An order keeps who it was about: the name and the department of that day. The account id finds the orders of a person again
-- (export, erasure) after they were removed from attendance.
ALTER TABLE hr_orders ADD COLUMN employee_name text;
ALTER TABLE hr_orders ADD COLUMN department_name text;
ALTER TABLE hr_orders ADD COLUMN employee_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE hr_orders NO FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_employees NO FORCE ROW LEVEL SECURITY;
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
ALTER TABLE departments NO FORCE ROW LEVEL SECURITY;
UPDATE hr_orders o
   SET employee_name = coalesce(nullif(u.display_name, ''), e.display_name), employee_user_id = e.user_id,
       department_name = (SELECT d.name FROM departments d WHERE d.id = e.department_id)
  FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id
 WHERE e.id = o.employee_id;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_employees FORCE ROW LEVEL SECURITY;
ALTER TABLE hr_orders FORCE ROW LEVEL SECURITY;
GRANT UPDATE (employee_name) ON hr_orders TO davra_app;

-- 4. Erasing a person blanks the notes on their leave balance too.
GRANT UPDATE (note) ON attendance_balance_entries TO davra_app;

-- 5. The erased owner of a personal account: the workspace carried the person's name, and stayed in the list of accounts.
CREATE OR REPLACE FUNCTION release_personal_mailbox() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_org uuid := nullif(current_setting('app.current_org', true), '')::uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = v_org AND o.kind = 'personal') THEN RETURN; END IF;
  UPDATE trial_signups s SET org_id = NULL WHERE s.org_id = v_org;
  UPDATE organizations o SET name = 'Erased account' WHERE o.id = v_org;
END $$;
CREATE OR REPLACE FUNCTION platform_accounts(p_q text, p_limit integer, p_offset integer)
RETURNS TABLE (id uuid, name text, email text, created_at timestamptz, plan text, total bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, u.display_name, u.email, o.created_at, COALESCE(l.plan, 'standard'), count(*) OVER ()
  FROM organizations o
  JOIN LATERAL (SELECT x.display_name, x.email FROM users x WHERE x.org_id = o.id AND x.erased_at IS NULL ORDER BY x.created_at, x.id LIMIT 1) u ON true
  LEFT JOIN org_licenses l ON l.org_id = o.id
  WHERE o.kind = 'personal'
    AND (p_q = '' OR strpos(lower(u.display_name), lower(p_q)) > 0 OR strpos(lower(u.email), lower(p_q)) > 0)
  ORDER BY o.created_at DESC, o.id
  LIMIT greatest(1, least(p_limit, 100)) OFFSET greatest(0, p_offset)
$$;
