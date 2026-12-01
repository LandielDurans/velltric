# ADR-003 — Hybrid internal communication

## Context

Critical operations need predictability, complementary work benefits from decoupling.

## Decision or proposed direction

Use explicit calls for critical workflows, internal events for notifications and complementary jobs.

Decided for the Foundation's jobs (VLT-FND-014):

- A scan runs as a job in the daemon's process; its steps are explicit calls to the Capture module, and its state is recorded in SQLite at every change, so status is authoritative and outlives the process. Clients follow a job by reading it; since VLT-FND-017 they are also notified of its changes (below).
- States: `queued` → `running` → `completed`, `partial` or `failed`; `queued` → `cancelled`; `running` → `cancelling` → `cancelled`, or the outcome its current step reaches; `queued`, `running` and `cancelling` → `interrupted` when the daemon stops or starts with jobs that did not finish. Finished states are final, and no other transition is allowed. `planning`, `waiting` and `finalizing` are not used. A running job reports its stage, never a percentage.
- Durable recovery is limited to status: jobs left unfinished are marked `interrupted` at start, and none is resumed or retried.

Decided for job events (VLT-FND-017):

- Events are notifications only. `ScanJobs` publishes every change it records to a `JobEvents` port, after the change is stored; a failing publisher never affects the job. The daemon relays them, in its process, to the Server-Sent Events streams of the job's project. Nothing is persisted or replayed, and there is no `Last-Event-ID`: the job store stays authoritative, and a client that missed an event, or whose stream ended, reads the job.
- Clients never depend on events for a result: `velltric scan --wait` follows a job by its events, reads it when none came for 10 seconds, and reads it every 500 ms once the stream fails, ends or does not open.
- Events exist for jobs only. Other events, persisted or replayed events, WebSockets and the Web UI are not part of the Foundation.

## Consequences

Avoids distributed messaging; critical consistency cannot rely solely on events.

## Outstanding work

Durable job recovery and transaction boundaries pending.
