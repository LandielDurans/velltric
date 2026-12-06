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

Decided for responsive viewports (VLT-ANL-001):

- A scan observes its URL at one to three named viewports, smallest first: `mobile` (390 × 844), `tablet` (768 × 1024) and `desktop` (1280 × 800, the default). Only the size is emulated: the device scale factor stays 1, and there is no mobile user agent or touch.
- All viewports run in one turn of the session's call queue. Each clears the page, resizes it, navigates (checked against the scope again) and captures; cancellation, and whether the session was closed, are checked before each one, and cancellation again between its navigation and its capture. Clearing first means no page left by the previous viewport can block the resize, and a URL with a fragment loads again. A resize is bounded in time (10 seconds), like navigation and capture, so a page whose script never yields cannot hold its session. Afterwards the page is cleared and the session renders at `desktop` again.
- The job limit is 120 seconds per viewport. A viewport that fails lets the next one run. The job is `partial` with `viewport_failed` when another viewport was captured, and `failed` with the first error when none was. A cancellation that leaves viewports after a capture ends it `partial` with `viewport_cancelled`. A closed or lost session, or a lost browser, stops the viewports left, which count as failed; captures stored before it are kept. A job that runs out of time ends `failed` without its captures, which stay stored as snapshots.

Decided for analysis profiles (VLT-ANL-002):

- A scan names a profile, which is resolved at submission into a plan: the viewports to observe, in the order they run. The executor runs plans and does not know profiles. `quick`, the default, observes `desktop`; `deep` observes `mobile`, `tablet` and `desktop`; `custom` observes the viewports the scan names, and is implied when it names some. `quick` and `deep` take no viewports, and `custom` needs them.
- A viewport is a name or a size written `WIDTHxHEIGHT`, 320 to 3840 pixels wide and 320 to 2160 high; a size with a name takes it. A scan observes one to three distinct viewports, narrowest first, then shortest. The device is not emulated below the desktop width, 1280 pixels.
- Every profile runs the same analysis for now: Quick and Deep differ only in their viewports. Each later analysis states whether Quick runs it; Deep runs all of them, and Custom will choose. The Quick Scan is not complete until then.
- The `basic` profile of the Foundation is retired: a scan naming it is refused. Jobs stored with it read as `quick`, or as `custom` when they captured other viewports than `desktop`, which a `basic` scan could since VLT-ANL-001.

## Consequences

Improves efficiency; requires consistency, cancellation and dependency tracking.

## Outstanding work

Exact executor, concurrency budgets and job transitions pending.
