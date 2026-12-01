# ADR-002 — Module boundaries and data ownership

## Context

Prevent cross-module coupling and inconsistent writes.

## Decision or proposed direction

Eight logical modules: Workspace, Capture, Analysis, Knowledge, Blueprint, Composition, Reconstruction, Verification. Owners control writes; workflows coordinate through public contracts.

Decided for the Foundation (VLT-FND-013): the basic reference blueprint, derived from one snapshot, belongs to the Capture module for now, which derives it with each capture and stores it with the snapshot. The Blueprint module takes it over when blueprints draw on knowledge from several observations.

## Consequences

Supports independent evolution; ownership and transaction boundaries need explicit review.

## Outstanding work

Formal ratification and detailed dependency graph pending.
