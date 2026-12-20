# 0006. Launch timeline and mandatory pre-launch list

Status: Accepted, 2026-12-20

## Context
SamMeet has no real users yet. The current host is a staging environment (staging2), not production. Launch is planned for
2028-2029. Some items are needed for any real customer data and cannot be deferred to launch week.

## Decision
- Launch is planned for 2028-2029.
- Backups of staging data are off by decision until launch preparation.
- The following are mandatory before launch:
  1. A versioned encryption-key ring with key rotation.
  2. Per-purpose object-storage accounts.
  3. A production host, with backups and restore drills.
  4. MLS group keys and an independent cryptography review (ADR 0003).
  5. Signed release artefacts.

## Consequences
- Staging data has no backup and no restore guarantee. Recovery objectives do not apply to staging.
- Real customer data is not accepted before the whole list is done.
- The list is the launch gate; items are tracked in `docs/STATUS.md`.
