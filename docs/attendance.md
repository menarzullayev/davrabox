# Employee attendance (HR module)

Status: planned. Decision record: [ADR 0007](adr/0007-employee-attendance-module.md). Updated 2026-12-20.

This document is for developers. It describes the concepts, flows, stored data and contracts of the HR attendance module.
Meeting attendance (who joined which call) is not part of this module.

## Concepts

- **Employee:** a person whose work attendance is recorded. Either an organisation member (has a SamMeet account) or an
  legacy employee without an account (phase 1 only: such rows are inactive, kept for history; every employee now has an account).
- **Office zone:** a geofence made of one or more points and a radius. An organisation can have several branches, each with
  one or more zones.
- **Schedule template:** weekday working hours, lunch break and grace minutes. Assigned to an employee or a department;
  the organisation's own working hours (`attendance_settings.default_schedule_id`, `PUT /v1/admin/attendance/default-schedule`) apply to everyone
  else. Each organisation admin sets them in HR > Attendance settings > Working hours; the first schedule created there becomes the default.
- **Check-in event:** one arrival, at most one a working day (a second is refused with `already_checked_in` and the time of the first).
  Departures are not recorded (owner decision 2026-12-23); rows of `kind = 'out'` from before stay in the table and are never read. With time, location, device, verification result and an optional face crop.
- **Day status:** computed from the arrival and the schedule: present, late, absent, day off, or unscheduled.
- **Request:** an employee's correction or absence request. It is approved or rejected by the department manager (or the
  administrator). Absence types are defined by the administrator.
- **Reference photos:** photos uploaded by the administrator for face verification, stored with recorded consent.

## Roles

| Role | Can do |
|---|---|
| Employee | See own history; check in on arrival; file requests |
| Department manager | See own department; approve corrections and absences |
| Administrator | Everything in the module: employees, reference photos, zones, schedules, settings, retention, reports |

Every correction is written to the audit log. The original event is kept and the correction is stored as a new record.

## Flows

**Admin setup**
1. Create employees (members; every employee has an account) and departments.
2. Upload reference photos per employee; consent is recorded at upload.
3. Define office zones (points and radius) per branch.
4. Create schedule templates and assign them to employees or departments.
5. Set the retention period for check-in face crops and the remote-work exceptions.

**Check-in (Android app)**
1. The user taps "Ishga keldim".
2. The device reads its location. Low accuracy: the user is asked to retry. Mock location (Android): refused.
3. The server checks the location against the employee's zones. Outside all zones: refused, unless remote work is allowed for
   that employee.
4. The device captures frames, checks face quality and performs the random head-pose challenge.
5. The server matches the frames against the employee's reference embeddings, checks the challenge and returns a decision.
6. On success, the event is stored with the location, device and face crop.

**Request and approval**
1. The employee files a correction (a missed check-in: the time they arrived) or an absence request.
2. The department manager approves or rejects it. Both the decision and the original data are kept.

**Hours in the timesheet**
Without departures the schedule is the measure: a day the person came counts the planned hours of that day (`timesheet.hours.ts`); a day
without a plan counts as a day at work with no hours. Codes: P present, L late, A absent, an absence type's three letters, `-` day off.

**Reports**
- Today dashboard: who is in, late, absent.
- Monthly timesheet in Excel and PDF (phase 1). The grid and the files show signs: ✓ came, K late, ✕ absent, T approved absence (L/E in
  English, О/У in Russian), a grey cell for a day off. The API's JSON and CSV keep the codes P, L, A, - and the absence type's three letters.
- PDF reports (phase 2).

## Shifts (phase 3, wave 1: backend)

- **Shift type:** org-level name, start, end, break and grace minutes. End <= start crosses midnight (a night shift belongs to the
  day it starts; equal = 24 h).
- **Pattern:** a cycle of 1..62 days, each a shift type or off (2/2, 3/3, 24/48, 5/2, custom). **Assignment:** a pattern for an
  employee from a start date (cycle day 0) to an optional end date; assignments of one employee never overlap.
- **Override:** one employee and day set to a shift type or off; beats any pattern.
- **Draft and publish:** assignments and overrides count only in months an admin or manager published
  per department (`attendance_roster_months`, department NULL = employees without a department; a manager publishes only
  their own departments, the no-department group and `departmentId=all` are admin-only). Editing a month published for the employee's department applies at once and is logged in `attendance_roster_changes` (wave 2
  turns these into employee notices; shift-type and pattern edits write one row per month published for any department, employee NULL). Weekly schedules and holidays are not drafts.
- **Day plan (one resolver, `shifts.ts` `resolveDayPlan`):** published override > published pattern > employee, department or organisation weekly
  schedule > none. A holiday or transferred day off is a day off unless an override schedules a shift (then `holidayWork`). A
  `working_day` row makes a weekly day off a working day with the weekly template's Monday hours (else its most common hours). Pattern days on a holiday are off.
- **Holidays:** `attendance_holidays` per organization. The fixed Uzbek public holidays are added once per year on first read
  (a deleted row stays deleted); the admin adds Hayit dates, transferred days off and working Saturdays.
- **Wired in:** check-in status and the check-in window (shifts only: from `checkin_before_min` = 120 before the start to
  `checkin_after_min` = 240 after the end, admin-editable), the HR history
  and today views, and the timesheet (a holiday is never absent). Without shifts and holidays behaviour is unchanged.
- **Night hours:** `attendance_shift_settings` night window (default 22:00-06:00); `nightMinutes()` splits a planned interval.
- **API** (`/v1/attendance/shifts/...`): settings, types, patterns, holidays: admin writes, staff read (holidays: any employee);
  assignments, overrides, publish/unpublish (`?departmentId=<id>|all`), roster, changes: admin or the manager of the employee's department (others 403);
  `my-plan?from=&to=`: the employee's own published plan.

## Roster screen, Excel, swaps and notices (phase 3, wave 2)

- **Screens** (HR, `/hr`): managers and administrators get **Shift roster** (month x employee grid of resolved plans,
  department filter, edit a cell, assign a pattern from a date, Publish/Unpublish per department, Excel in and out) and swap approvals
  under **Team**; administrators also get **Shift setup** (night and check-in windows, shift types, patterns, holiday calendar).
  Employees get **My schedule** (own published month from `my-plan`) and their swaps.
- **Excel template** (`GET shifts/roster-export`, `POST shifts/roster-import`): one sheet; row 1 = `employee_id`, `name`, then one ISO date per day;
  one row per employee; a cell is a shift type name, `OFF`, or empty (= leave as it is). Importing an untouched export changes nothing.
  The file (octet-stream body, at most 256 KiB, at most 500 rows) is checked as a whole: any bad header, employee (not of the chosen department,
  unknown, duplicated) or shift name returns `200 { applied: false, errors: [{ row, col, code }] }` and writes nothing; otherwise the
  differing cells become draft overrides (logged like manual edits when the month is already published).
- **Swaps** (`/v1/attendance/swaps`): requester and a colleague of the same department exchange their plans on the requested day(s).
  One day: both plans are exchanged. Two days: the requester must work on his day while the partner is off, and the partner on his
  day while the requester is off; each then works the other's day. Both days must be in the future and have a published roster plan.
  States: `pending_partner` -> partner accepts -> `pending_manager` -> department manager or administrator (never a party) approves ->
  `approved`; ends: `declined`, `rejected`, `cancelled`, `expired` (the first day started; applied lazily on every read or action).
  Approval re-checks the plans, writes overrides for both, logs them in `attendance_roster_changes` (marked as told) and creates a `swap` notice for both.
- **Notices job** (`roster-notices.job.ts`, every 15 minutes, advisory lock): un-notified `attendance_roster_changes` become one `roster_change` notice
  per affected employee and day, then `notified_at` is set, in one transaction per organization. Organization-wide rows (a shift type or pattern edited)
  carry `ref_id` and reach the employees of published departments whose assignments or overrides in that month use it (rows without `ref_id`:
  everyone with an assignment or override that month). A second change on the same day marks the notice unread again (unique key unchanged).

## Leave balances (phase 3, wave 2)

- **Rule per absence type** (admin-editable, `attendance_absence_types`): `tracks_balance`, `quota_days` (default 21 when a tracked type is
  created without one), `unit` (`calendar` | `working` days), `accrual` (`monthly` = quota/12 at the start of each month, or
  `upfront` = the year's quota on 1 January), `carry_over_cap` (0 = none, NULL = unlimited). Balance year = calendar year. Switching tracking
  on starts accrual in the current year (`balance_from_year`); earlier years are never back-filled. Untracked types are unchanged.
- **Ledger** (`attendance_balance_entries`, append-only, RLS): `accrual`, `deduction` (one per approved request, unique on the
  request), `adjustment` (admin only, note required, audited `attendance.balance.adjust`; the audit entry holds ids and days, not the note), `expiry`
  (year rollover). Balance = sum of all rows. Past rows are never rewritten: a changed quota or hiring date applies to periods not
  accrued yet; history is corrected by an adjustment. Deleting an absence type deletes its ledger (the audit log keeps the delete).
  An approved absence can be taken back (`POST attendance/requests/:id/withdraw`, administrators; an absence held by an HR order goes with
  the order): the days return as an adjustment, and in a year that already expired what is above the carry-over cap expires again at once.
  The employee withdraws a request nobody has answered. Both end in the state `withdrawn`. A closed month refuses such changes (`month_closed`).
  Nothing is earned after the last working day, nor in a month that lies entirely inside a break (`attendance_employees.breaks`).
- **Accrual mechanism:** computed on read and written idempotently. Every balance read (own, preview, team, ledger, the pending list,
  adjustment) first inserts the accruals and expiries owed up to today; each has a unique period key (`2026-03`, `2026`), so repeated or
  racing reads add nothing twice. No daily job.
- **Start and pro-rating:** accrual starts at the employee's `hired_on` (set by an admin: `PUT /v1/admin/attendance/balances/employees/:id/hired-on`),
  else the day the employee was added. The start year is pro-rated by whole months, the start month counted in full: `quota x (13 - month) / 12`;
  monthly amounts are rounded so the year adds up exactly.
- **Rollover:** when a year is closed, what the balance holds above `carry_over_cap` expires (`expiry` entry for that year); the rest
  carries on. A negative balance carries on in full and later accruals repay it. A request approved after its year has rolled over
  is deducted in its own year and can make that year's expiry too large; an admin corrects it with an adjustment.
- **Counting rule** (`balances.ts` `countLeaveDays` + `leaveDayOf`, the one place to change after HR or the lawyer confirms the legal rule):
  the days of the request (local dates from..to) minus holidays and transferred days off; with the `working` unit also only days the employee's
  day plan (`resolveDayPlan`: published shift, else weekly schedule) works; an employee with no schedule at all counts Monday to Friday.
  A `working_day` row counts as a normal working day. Holiday work (a shift on a holiday) is still not deducted. The deduction is booked in the year the request starts.
- **Over balance:** never blocks. The request form calls `preview` and shows "N days over"; the approvals list carries the same `balance` per pending
  absence request; approval may make the balance negative.
- **API:** `GET /v1/attendance/balances` (own: per tracked type balance, carriedIn, accrued, adjusted, used, pending), `GET /v1/attendance/balances/preview?absenceTypeId&from&to`
  (own), `GET /v1/attendance/balances/team?departmentId` (managers: their departments, others 403; admins: all), `GET /v1/attendance/balances/ledger?absenceTypeId&employeeId`
  (own, a manager's department, any for an admin; others 403), `POST /v1/admin/attendance/balances/adjustments` and `PUT /v1/admin/attendance/balances/employees/:id/hired-on` (admin);
  the rule is edited with the existing `POST/PUT /v1/admin/attendance/absence-types`. Not built: a CSV export of balances.

## Employees' details and documents

- **Who:** administrators only. The list shows everyone the orders page offers (active, or left within a year), and those who left earlier
  while something of theirs is stored. Only people with a row in `attendance_employees` can have details, documents or orders.
- **Details** (`hr_person_details`): one form per employee, the source of the obyektivka and of the places in an order. Sealed as one JSON
  with the organisation's key; only the position also stands in the open. Every save sends the version it was opened with; a
  save in between answers `409 changed`.
- **Documents** (`hr_documents`): at most 100 per employee, 15 MB each: PDF, JPEG, PNG, WEBP, HEIC, DOC, DOCX, XLSX, recognised by the bytes
  (`people-files.type.ts`); Office files with macros are refused. The antivirus must answer, or nothing is stored. The title, the
  file name and the number are sealed in the row under a data key of their own (bound to `<id>:meta`).
- **Which documents are asked for** is the organisation's own setting (`hr_settings.required_docs`). Form 086 is issued by a clinic: it is stored, never generated.
- **Signed orders:** a document with `order_id`; the order must be of the same employee. The register shows the newest one.
- **Audit:** opening, saving and downloading are logged with ids and kinds, never a name, a number or a file name.
- **Removal:** the objects of deleted rows are deleted at once; a database trigger keeps their keys in `hr_deleted_objects`, so what storage
  could not delete, or what went with a deleted organisation, is removed by the hourly job. A change of the organisation's key moves both tables (`docs/byok.md`).

## Data stored and why

| Data | Why | Protection |
|---|---|---|
| Employee identity and department | Who the attendance belongs to | Access by role |
| Reference photos | Face verification reference | Encrypted at rest |
| Face embeddings (from reference photos) | Matching without re-reading photos | Encrypted at rest |
| Front photo per check-in (about 320 px, 15 kB) | Evidence for disputes and review | Encrypted; deleted after the administrator's period, 365 days by default; shown in the check-in log, each view audited |
| Location (coordinates, accuracy) per check-in | Geofence proof | Access by role |
| Check-in events and corrections (with originals) | Timesheet and audit | Append-only history; every change audited |
| Personal details and documents of employees | The personal file, obyektivka and orders | Encrypted with the organisation's key; administrators only, each opening audited |
| Consent record per employee | Legal basis for face data | Kept with the reference photos |

## Devices

- Android app: the only personal way to check in (owner decision 2026-12-23): location with the system's mock flag, face, challenge.
- Browsers (computer or phone): refused with `android_app_only`, because their position is easily faked; the page says how to get the app.
  iPhone: later, with an app of its own.
- Known limit: the app's name (`source: android`) is a claim in the request, so a technically skilled person could forge it. The
  fix is hardware key attestation (AndroidKeyStore), planned; it needs a real phone to test. The face check applies either way.
- Office kiosk (/kiosk): an admin creates a kiosk (name + zone) and gets a one-time code (15 min, shown once). The device pairs and keeps
  a revocable token that can only do kiosk check-ins. The server identifies the person one-to-many; when the face service is unsure
  it offers two names and the person picks themselves, then the server verifies that pick on the same frames (re-sent by the kiosk,
  tied by a hash). Reference embeddings are decrypted per request, never cached; up to 2000 people.

## Face service contract (high level)

The face service is a separate internal Python service on ONNX Runtime (CPU). It is reachable only from the internal network;
the API is its only caller. The contract has three operations:

- **Enroll:** input is a reference photo. Output is a face embedding, or a rejection reason (no face, several faces, low
  quality). The API stores the embedding encrypted.
- **Verify:** input is a set of captured frames, the challenge sequence that was issued, and the employee's reference
  embeddings. Output is a decision (accepted or rejected), with a reason code and a quality summary. The challenge is checked
  here, not on the device.
- **Identify** (kiosk): input is the frames, the challenge and a gallery of employees with their embeddings (max 2000); output is
  the best match and the second, a decision (accept, reject or confirm) and the liveness and anti-spoof verdicts.

Match thresholds are not fixed yet. They are set after accuracy is measured on office data.

## Phases

All three are built and running on staging (#260-#271, 2026-12-20); none is yet tested on real faces or devices.

1. **Core flow:** employees, reference photos, zones, schedules, Android and phone-browser check-in (geofence, face,
   active challenge), stored crops, requests and approvals, today dashboard, monthly Excel/CSV.
2. **Hardening and reach:** passive anti-spoof model, office kiosk with 1:N identification (every employee has an account), PDF reports.
3. **Planning:** shifts (wave 1 backend, wave 2 roster screen, Excel, swaps, notices), leave balances, timesheet columns for planned, night and holiday hours and leave days.

## Open questions

- Match thresholds (after accuracy measurement).
- Legal review of the consent text and of biometric data handling, and of the leave rule (21 days, public holidays not deducted).
- Timesheet column headers are English only.
- Licence of the face models: owner checks.
