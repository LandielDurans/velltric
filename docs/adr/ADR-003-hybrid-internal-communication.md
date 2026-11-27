# ADR-003 — Hybrid internal communication

## Context

Critical operations need predictability, complementary work benefits from decoupling.

## Decision or proposed direction

Use explicit calls for critical workflows, internal events for notifications and complementary jobs.

## Consequences

Avoids distributed messaging; critical consistency cannot rely solely on events.

## Outstanding work

Event delivery, durable job recovery and transaction boundaries pending.
