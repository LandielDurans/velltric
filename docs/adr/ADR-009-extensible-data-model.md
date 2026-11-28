# ADR-009 — Extensible data model

## Context

Future advanced engines should not require pervasive schema redesign.

## Decision or proposed direction

Use relational core and category-specific validated versioned JSON extensions. Separate evidence, knowledge and derived representations.

Decided for identifiers:

- A project identifier is a UUID version 7 (RFC 9562).
- The core never generates identifiers. It obtains them through a port. The generator is implemented outside the core (ADR-008).
- `ProjectId` accepts only the canonical lowercase textual form of a UUID v7. Any other value is rejected, including uppercase forms and other UUID versions. Values are not normalized.

The identifier format of entities other than projects remains undecided.

## Consequences

Balances integrity and evolution; schema and revision handling required.

## Outstanding work

Identifier formats of entities other than projects, physical schema beyond projects, and category contracts pending.
