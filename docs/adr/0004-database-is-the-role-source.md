# 0004. The database is the source of truth for a member's role

Status: Accepted, 2026-12-20

## Context
Authorization decisions must not depend on what an identity token says about a user's role. Roles can change after a token is
issued, and a token that carries roles keeps the old role until it expires.

## Decision
- The database is the single source of truth for a member's role in an organization or meeting.
- The identity token says who the user is. It is not used to decide what the user may do.

## Consequences
- Role changes are read from the database on the server side; they do not wait for a new sign-in.
- The implementation is pending: the decision is recorded now, and the code change is tracked in `docs/STATUS.md`.
- Until that change lands, the status of each role check is stated in `docs/audit/FEATURE_GAP.md`, not assumed from this ADR.
