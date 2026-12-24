/**
 * The day a person started, for `attendance_employees e LEFT JOIN users u`. It is kept on the account (users.hired_on, the date in
 * the employee form); only a person without an account has it on the attendance row. Every reader uses this one expression, so the
 * timesheet and the leave balance cannot disagree.
 */
export const HIRED_ON = 'CASE WHEN e.user_id IS NULL THEN e.hired_on ELSE u.hired_on END';
