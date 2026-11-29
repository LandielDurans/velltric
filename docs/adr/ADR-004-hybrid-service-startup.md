# ADR-004 — Hybrid service startup

## Context

Clients must share a persistent local service.

## Decision or proposed direction

Start daemon manually or on demand; independent of client lifetime; no auto-start at OS boot by default. Release auxiliary resources when idle.

Decided for the local daemon:

- One daemon runs per data directory. It takes `daemon.lock` with an exclusive create holding its `pid` and `instanceId`. An existing lock is stale when its process is not alive, or when it is alive but `daemon.json` is still missing after a startup grace period of 3 seconds, or its health check does not answer with the recorded `instanceId`. A stale lock and state are removed and the start continues; otherwise the daemon exits with code 3.
- On `SIGINT` and `SIGTERM` (and `SIGBREAK` on Windows), the daemon closes the HTTP server and the project store, removes `daemon.json` and `daemon.lock`, and exits with code 0. A start that fails after creating the lock removes what it created.
- The daemon is started manually with `node apps/daemon/dist/main.js [--data-dir <path>]`. The `velltric` command manages projects through a running daemon and never starts it; on-demand start by clients is not decided yet.

## Consequences

Improves continuity; requires startup coordination and recovery.

## Outstanding work

Daemon naming, lock semantics, process cleanup, idle policies and resource profiles pending.
