# ADR-008 — Hybrid persistence

## Context

Structured knowledge and binary artifacts have different storage needs.

## Decision or proposed direction

Use SQLite and filesystem artifact store; adaptive retention and last-valid replacement. Keep sensitive session material separate.

## Consequences

Flexible storage; cross-store consistency and cleanup require design.

## Outstanding work

CAS/SHA-256 details, database topology, backup, retention and recovery pending ratification.
