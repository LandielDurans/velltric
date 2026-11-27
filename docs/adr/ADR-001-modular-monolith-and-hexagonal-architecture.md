# ADR-001 — Modular monolith and hexagonal architecture

## Context

Local-first product needs clear boundaries without distributed operational complexity.

## Decision or proposed direction

Use a modular monolith with ports and adapters. Core is independent of transports and infrastructure. Auxiliary processes are permissible.

## Consequences

Simplifies distribution and testing; requires dependency discipline.

## Outstanding work

Physical package layout in ADR-015; isolated worker design pending.
