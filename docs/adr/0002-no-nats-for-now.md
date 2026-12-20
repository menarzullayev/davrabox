# 0002. No NATS for now; events stay in-process

Status: Accepted, 2026-12-20

## Context
The original plan named NATS as the message bus between services. The current code does not use NATS: domain events are
handled inside the API process. No feature needs a broker today, and running one would add an operated component.

## Decision
- NATS is not used.
- Events stay in-process until a concrete need appears (for example a second API instance that must receive the same events,
  or a consumer outside the API).

## Consequences
- One fewer component to deploy, secure, back up and monitor.
- Events do not cross API instances. Running more than one API instance requires a cross-instance event path first; this
  decision must be revisited before that step.
- The original plan text about NATS is historical and is not a requirement.
