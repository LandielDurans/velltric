# Domain model

| Entity                  | Purpose                                                       |
| ----------------------- | ------------------------------------------------------------- |
| Workspace               | Local environment and data ownership                          |
| Project                 | Isolated unit of work                                         |
| Reference               | Main or complementary observed application                    |
| Session                 | Isolated browser context and control ownership                |
| Page                    | Logical location within a reference                           |
| Section / Component     | Observed target or inferred reusable definition               |
| State                   | Observable interactive condition, independent of viewport     |
| Viewport                | Rendering conditions, including dimensions                    |
| Snapshot                | Observation of target, state, viewport and capture conditions |
| Evidence                | Sanitized source and provenance for extracted facts           |
| Artifact                | Physical content addressed by its storage identity            |
| Knowledge               | Typed, classified facts or inferences with evidence links     |
| Blueprint               | Derived, versioned representation of knowledge                |
| Composition             | Explicit selection and precedence across references           |
| Requirement             | Developer-defined expected behavior or technical choice       |
| Reconstruction          | Desired specification and implementation target               |
| Validation / Divergence | Observable verification outcome                               |
| Job                     | Managed operation and durable status                          |

A project has references; references have pages and sessions. A snapshot belongs to a reference and target, and records state and viewport. Evidence can reference stored artifacts; many evidence records may refer to identical content. Knowledge can refer to multiple observations. A component definition is not proof of a framework component or source-code identity.

## Identity and revisions

Project identifiers are UUID version 7 (see below). Logical identifiers of other entities and content hashes are proposed. URLs, selectors and display names are mutable, not primary identity. A knowledge revision tracks dependency validity without requiring complete history.

Decided for identifiers:

- A project identifier is a UUID version 7 (RFC 9562).
- The core never generates identifiers. It obtains them through a port. The generator is implemented outside the core (ADR-008).
- `ProjectId` accepts only the canonical lowercase textual form of a UUID v7. Any other value is rejected, including uppercase forms and other UUID versions. Values are not normalized.

The identifier format of entities other than projects remains undecided.

## Extensible knowledge envelope

```json
{
  "id": "example-knowledge-id",
  "projectId": "0192f1c4-7d3a-7b2e-8c41-5f6a7b8c9d0e",
  "subjectId": "example-component-id",
  "kind": "visual.properties",
  "schemaVersion": "1.0.0",
  "producer": { "engine": "visual", "version": "0.1.0" },
  "classification": "observed",
  "evidenceIds": ["example-evidence-id"],
  "payload": { "backgroundColor": "#2563EB", "borderRadiusPx": 8 }
}
```

Illustrative IDs and properties only. Each payload must validate against its category schema. Classifications are `observed`, `inferred`, `user_defined` and `unknown`. Preserve provenance at the appropriate fact granularity. Unknown means unknown, not a fabricated default.

## Consistency rules

Retain the last valid result per target/state/viewport/category until a valid replacement exists. Partial results do not silently overwrite unrelated facts; known invalidated facts must be marked stale or unavailable. The physical schema, identity reconciliation and invalidation rules require detailed implementation specifications.
