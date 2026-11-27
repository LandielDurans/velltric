# ADR-004 — Hybrid service startup

## Context

Clients must share a persistent local service.

## Decision or proposed direction

Start daemon manually or on demand; independent of client lifetime; no auto-start at OS boot by default. Release auxiliary resources when idle.

## Consequences

Improves continuity; requires startup coordination and recovery.

## Outstanding work

Daemon naming, lock semantics, process cleanup, idle policies and resource profiles pending.
