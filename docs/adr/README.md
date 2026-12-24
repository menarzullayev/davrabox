# Architecture decision records

Decisions are recorded as numbered records. A changed decision gets a new record that supersedes the old one; the old record
is not rewritten.

| No. | Decision | Status |
|---|---|---|
| [0001](0001-compose-is-the-deployment.md) | Docker Compose is the deployment; Kubernetes artefacts are frozen | Accepted, 2026-12-20 |
| [0002](0002-no-nats-for-now.md) | No NATS for now; events stay in-process | Accepted, 2026-12-20 |
| [0003](0003-e2ee-in-stages.md) | End-to-end encryption is delivered in three stages | Accepted, 2026-12-20; stage 1 done (#273); stage 2 built (per-participant keys, re-key, security code) |
| [0004](0004-database-is-the-role-source.md) | The database is the source of truth for a member's role | Accepted, 2026-12-20; done (#257) |
| [0005](0005-core-e2e-suites-in-ci.md) | Four core browser end-to-end suites run in CI | Accepted, 2026-12-20; done (`e2e.yml`, #253, #273, #276) |
| [0006](0006-launch-timeline-and-pre-launch-list.md) | Launch timeline and mandatory pre-launch list | Accepted, 2026-12-20 |
| [0007](0007-employee-attendance-module.md) | Employee attendance module (HR): geofence and face check-in, in three phases | Accepted, 2026-12-20; phases 1-3 built (#260-#271) |
| [0008](0008-account-model.md) | Personal accounts by sign-up; organisations opened only by the platform administrator | Accepted, 2026-12-22 |
| [0009](0009-automatic-e2ee.md) | Every new meeting is end-to-end encrypted, without a key in the link | Accepted, 2026-12-24; built |
