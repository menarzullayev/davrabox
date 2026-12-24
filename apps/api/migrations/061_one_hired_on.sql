-- One hire date. The balances page wrote attendance_employees.hired_on, the employee form users.hired_on: the leave balance and the
-- timesheet could start on different days. The account's date is the one now; the date set on the balances page moves there where
-- the account has none. attendance_employees.hired_on stays only for people without an account.
ALTER TABLE attendance_employees NO FORCE ROW LEVEL SECURITY;
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
UPDATE users u SET hired_on = e.hired_on
  FROM attendance_employees e
 WHERE e.user_id = u.id AND e.org_id = u.org_id AND u.hired_on IS NULL AND e.hired_on IS NOT NULL;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE attendance_employees FORCE ROW LEVEL SECURITY;
