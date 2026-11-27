# ADR-006 — Adaptive dependency-aware pipeline

## Context

Analyses differ in required capabilities and resource needs.

## Decision or proposed direction

Plan dependencies, reuse valid evidence, parallelize independent work within limits, serialize browser state changes.

## Consequences

Improves efficiency; requires consistency, cancellation and dependency tracking.

## Outstanding work

Exact executor, concurrency budgets and job transitions pending.
