# ADR-002 — Module boundaries and data ownership

## Context

Prevent cross-module coupling and inconsistent writes.

## Decision or proposed direction

Eight logical modules: Workspace, Capture, Analysis, Knowledge, Blueprint, Composition, Reconstruction, Verification. Owners control writes; workflows coordinate through public contracts.

## Consequences

Supports independent evolution; ownership and transaction boundaries need explicit review.

## Outstanding work

Formal ratification and detailed dependency graph pending.
