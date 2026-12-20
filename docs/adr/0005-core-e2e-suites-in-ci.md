# 0005. Four core browser end-to-end suites run in CI

Status: Accepted, 2026-12-20

## Context
The repository has many browser end-to-end suites. Running all of them in CI is slow and several of them no longer match the
product. The core product paths must be checked on every change.

## Decision
- Four core suites run in CI on Linux with Chromium: call, guest, E2EE and admin.
- The other suites are retired from CI. Their replacement is in progress in a separate change.

## Consequences
- CI covers the core call, guest access, E2EE and administration flows on every change.
- Features covered only by retired suites have no automated browser check until the separate change lands. Their status in
  `docs/audit/FEATURE_GAP.md` must not be read as CI-verified.
- The four suites are the minimum required checks for merging a change that touches those flows.
