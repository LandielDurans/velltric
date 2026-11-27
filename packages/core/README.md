# @velltric/core

Domain and application logic for Velltric. This package has no runtime dependencies and must stay independent of transports, databases, browser automation, UI frameworks and platform APIs (ADR-001).

The independence is enforced, not only documented:

- `tsconfig.base.json` compiles with `types: []` and without DOM libraries, so Node.js and browser globals do not type-check.
- `eslint.config.js` rejects imports of `node:*` modules and of infrastructure or UI packages from `packages/core/src`.

## Layout

Code is grouped by logical module (ADR-002) and, inside a module, by layer. A folder is added only when an implementation needs it.

```text
src/
  index.ts              package entry point
  workspace/
    index.ts            public surface of the Workspace module
    domain/             entities and value objects
```

Only the Workspace domain layer exists today. Application workflows and infrastructure ports are added when a workflow requires them.

## Workspace: Project

`Project` is the isolated unit of work. The implemented rules come from `docs/architecture/DOMAIN_MODEL.md`:

- A project has a logical identity that is assigned once and supplied from outside the domain.
- The identity never depends on mutable attributes. Projects may share a display name, and renaming keeps the identity.
- Two `Project` instances denote the same project when their identities are equal.

## Provisional choices

These are internal modeling choices made to keep the slice usable. They are not public contracts and may change when the related decisions are taken.

| Choice                                                                           | Pending decision                          |
| -------------------------------------------------------------------------------- | ----------------------------------------- |
| `ProjectId` is an opaque, non-blank string compared exactly; no format is parsed | Identifier format, UUID variant (ADR-009) |
| Identifier generation is not implemented; callers supply the identity            | Identifier format (ADR-009)               |
| `ProjectName` trims surrounding whitespace and rejects blank names               | Naming rules are not specified            |
| `WorkspaceValidationError` codes are internal                                    | Public error mapping (ADR-016)            |
| Package name `@velltric/core`, private and unpublished                           | Package publishing names (ADR-015)        |
| Module-first folder layout                                                       | Detailed dependency graph (ADR-002)       |

Not implemented: references, authorized scope, sessions, persistence, configuration and any public API representation.
