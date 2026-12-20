# 0003. End-to-end encryption is delivered in three stages

Status: Accepted, 2026-12-20

## Context
Meetings can run in an end-to-end encrypted (E2EE) mode. Today one shared key per meeting is carried in the meeting link, and
the group key is not rotated when participants change. A full group-key design (MLS, RFC 9420) and an independent review of
the cryptography are needed before launch, but the feature is useful earlier if it is honest about its limits.

## Decision
1. Now: the client encrypts whenever the meeting key is present in the browser. When a call is not end-to-end encrypted, the
   client shows this clearly.
2. Later: per-participant keys, key change when a participant leaves, and a security code that participants can compare.
3. Before launch: MLS (RFC 9420) group keys, and an independent cryptography review.

## Consequences
- Stage 1 is the only E2EE behaviour in use. Its limits (shared meeting key, no rekey on leave, no security code) are stated
  in the product and in `docs/STATUS.md`; they are not described as full end-to-end protection.
- Some features that need server-side media processing stay unavailable in E2EE meetings, by design.
- Stage 3 is a launch blocker listed in ADR 0006.
