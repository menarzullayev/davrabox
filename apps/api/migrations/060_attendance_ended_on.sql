-- The last working day of an employee. A person who left used to disappear from every timesheet, also from the months they
-- worked, and a blocked account was counted as absent every day. Now the days after ended_on do not count and the earlier
-- ones stay. NULL = still working. The database keeps it, whichever way a person is made inactive or blocked: the day it
-- happened, unless the administrator gives another date; an active person whose account is open has none.
ALTER TABLE attendance_employees ADD COLUMN ended_on date;

-- People who left before this column: the day of their last check-in (nothing better is known; the administrator can change it).
-- The policy is lifted for the owner only, inside this migration.
ALTER TABLE attendance_employees NO FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_checkins NO FORCE ROW LEVEL SECURITY;
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
UPDATE attendance_employees e
   SET ended_on = coalesce(
         (SELECT (max(k.at) AT TIME ZONE 'Asia/Tashkent')::date FROM attendance_checkins k WHERE k.employee_id = e.id AND k.status <> 'rejected'),
         CASE WHEN e.active THEN (e.created_at AT TIME ZONE 'Asia/Tashkent')::date END)
 WHERE NOT e.active OR EXISTS (SELECT 1 FROM users u WHERE u.id = e.user_id AND u.disabled);
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_checkins FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_employees FORCE ROW LEVEL SECURITY;

CREATE FUNCTION attendance_keep_ended_on() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.active AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.disabled) THEN
    NEW.ended_on := NULL;
  ELSIF NEW.ended_on IS NULL THEN
    NEW.ended_on := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attendance_employees_ended_on BEFORE UPDATE OF active, ended_on ON attendance_employees
  FOR EACH ROW EXECUTE FUNCTION attendance_keep_ended_on();

-- Blocking or opening an account: the trigger above works the date out.
CREATE FUNCTION attendance_user_blocked() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE attendance_employees SET ended_on = ended_on WHERE user_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER users_attendance_ended_on AFTER UPDATE OF disabled ON users
  FOR EACH ROW WHEN (OLD.disabled IS DISTINCT FROM NEW.disabled) EXECUTE FUNCTION attendance_user_blocked();
