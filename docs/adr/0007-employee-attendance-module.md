# 0007. Employee attendance module (HR)

Amended 2026-12-23 (owner): only arrivals are recorded; check-out, unclosed days, left-early and overtime below no longer exist, and each
organisation sets its own working hours. See [attendance.md](../attendance.md).

Status: Accepted, 2026-12-20

## Context
SamMeet customers want to record employee work attendance (check-in and check-out at the office) in the same product they
use for meetings. Meeting attendance (who joined which call) is a separate, later feature. Attendance data is personal data,
and face data is biometric data, so the design must be reviewed for legal and privacy requirements before launch.

## Decision
- Scope now: employee work attendance only. It is a separate HR module, shown as a new tab in SamMeet. Meeting attendance is
  out of scope for this record.
- Employees are created by the organisation administrator. Two kinds exist: organisation members with a SamMeet account, and
  accountless employees (a separate list, used mainly by an office kiosk).
- Check-in and check-out use a "Keldim/Ketdim" button in the app. The device location is checked against office geofences
  (one or more points with a radius; several branches are supported). Outside all zones the check-in is refused, unless the
  administrator allows remote work for that employee. A low GPS accuracy asks the user to retry. A mock location reported by
  an Android device is refused.
- Every check-in is verified by face recognition against reference photos that the administrator uploads. Consent is recorded
  for each employee. Models: a small face detector (SCRFD-500M) and a face recognition model (MobileFaceNet), both from the
  InsightFace family.
- Verification is hybrid. The device captures frames, checks quality and performs the head-pose challenge. The server
  performs matching and makes the decision.
- Liveness: an active random head-pose challenge, checked on the server, from phase 1. A passive anti-spoof model follows in
  phase 2.
- Storage: reference photos and face embeddings are stored encrypted. A face crop is stored with each check-in. The
  administrator sets the retention period for check-in crops.
- Face matching runs in a separate internal face service (Python, ONNX Runtime, CPU). It is reachable only from the internal
  network; the API calls it. Match thresholds are set after accuracy is measured, not before.
- Schedules: templates (weekday working hours, lunch break, grace minutes) are assigned to employees or departments.
  Statuses are computed automatically: on time, late, left early, absent, overtime. Shifts come in phase 3.
- Roles: the employee sees their own history and files requests; the department manager sees their department, approves
  corrections and absences; the administrator sees everything, manages settings and reference photos. Every correction is
  audited and the original record is kept. Role checks follow ADR 0004.
- Devices: Android app, phone browser, computer (organisation opt-in), office kiosk (one-to-many identification, phase 2).
- Exceptions: employees request corrections and absences; a manager approves; absence types are defined by the administrator.
  A day without a check-out is marked as unclosed and the employee is reminded. The system never closes such a day
  automatically. Leave balances come in phase 3.
- Reports: a today dashboard, a monthly timesheet in Excel and CSV (phase 1), PDF reports (phase 2).
- Delivery in three phases:
  1. Core flow end to end: employees, reference photos, zones, schedules, Android and phone-browser check-in with geofence,
     face verification and active challenge, stored crops, requests and approvals, dashboard, monthly Excel/CSV.
  2. Passive anti-spoof, office kiosk and accountless employees, computer check-in, PDF reports.
  3. Shifts and leave balances.

## Consequences
- Privacy and legal: the module processes biometric data and employee location. Before launch the consent text, the legal
  basis, the retention default and the handling of biometric data need a legal review before production use.
- The retention period for check-in face crops is an administrator setting. Its default is an open question (see
  `docs/attendance.md`).
- The face service is an extra internal component with its own deployment and monitoring needs. It is not exposed outside
  the internal network.
- Location checks depend on device GPS quality. Some valid check-ins will be refused or retried; the remote-work exception
  covers the expected cases.
- Accountless employees need a login method that is not yet chosen (see `docs/attendance.md`).
- Matching quality is unknown until accuracy is measured on real office data. Thresholds stay unset until then.
- The module adds data that must be covered by the existing backup and launch rules in ADR 0006 and the status list in
  `docs/STATUS.md`.
