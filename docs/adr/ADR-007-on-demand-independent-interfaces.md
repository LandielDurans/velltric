# ADR-007 — On-demand independent interfaces

## Context

Users choose how to interact without always running frontend.

## Decision or proposed direction

Interactive launcher offers CLI, TUI and Web; explicit commands bypass menu; MCP independent. API stays active while daemon runs; Web UI enabled only on request.

## Consequences

Reduces unnecessary frontend startup; separate lifecycle management required.

## Outstanding work

Command names, non-interactive behavior, Web UI enable/disable implementation pending.
