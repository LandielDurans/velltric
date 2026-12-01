# ADR-006 — Adaptive dependency-aware pipeline

## Context

Analyses differ in required capabilities and resource needs.

## Decision or proposed direction

Plan dependencies, reuse valid evidence, parallelize independent work within limits, serialize browser state changes.

Decided for the Foundation's executor (VLT-FND-014):

- A basic scan has two steps, navigating and capturing, run in one turn of the session's call queue: no other call on the session, such as a synchronous navigation or capture, runs between them, so the job captures the page it navigated to.
- At most 2 jobs run at once and at most one per session; at most 20 wait, and a further submission is refused. A job running over 120 seconds fails with `job_timeout`; its step still ends within its own bounds (30 seconds to navigate, 60 to capture), and its session stays busy until then.
- Cancellation never interrupts a step: a queued job is cancelled at once, a running one stops before its next step, so no capture starts after cancellation was asked. Data stored before cancellation is kept, and a job cancelled while capturing ends with the capture's outcome.
- A scan is `partial` when its snapshot is incomplete or has no blueprint, and `failed` with an error code when a step fails; the code never carries a URL or page detail. A URL longer than 2048 characters once normalized is refused at submission, and a final URL that long fails the job with `url_too_long`; a status outside 100 to 599 is recorded as `null`. A scan submitted while the daemon stops is recorded `interrupted` at once.

## Consequences

Improves efficiency; requires consistency, cancellation and dependency tracking.

## Outstanding work

Exact executor, concurrency budgets and job transitions pending.
