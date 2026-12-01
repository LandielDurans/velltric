# ADR-003 — Hybrid internal communication

## Context

Critical operations need predictability, complementary work benefits from decoupling.

## Decision or proposed direction

Use explicit calls for critical workflows, internal events for notifications and complementary jobs.

Decided for the Foundation's jobs (VLT-FND-014):

- A scan runs as a job in the daemon's process; its steps are explicit calls to the Capture module, and its state is recorded in SQLite at every change, so status is authoritative and outlives the process. There are no internal events yet, and clients follow a job by polling.
- States: `queued` → `running` → `completed`, `partial` or `failed`; `queued` → `cancelled`; `running` → `cancelling` → `cancelled`, or the outcome its current step reaches; `queued`, `running` and `cancelling` → `interrupted` when the daemon stops or starts with jobs that did not finish. Finished states are final, and no other transition is allowed. `planning`, `waiting` and `finalizing` are not used. A running job reports its stage, never a percentage.
- Durable recovery is limited to status: jobs left unfinished are marked `interrupted` at start, and none is resumed or retried.

## Consequences

Avoids distributed messaging; critical consistency cannot rely solely on events.

## Outstanding work

Event delivery, durable job recovery and transaction boundaries pending.
