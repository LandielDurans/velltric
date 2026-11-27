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
    application/        use cases and the ports they need
```

Only the Workspace module exists today, with a domain layer and an application layer. The application layer defines the ports it needs; no adapter implements them yet.

## Workspace: Project

`Project` is the isolated unit of work. The implemented rules come from `docs/architecture/DOMAIN_MODEL.md` and ADR-009:

- A project has a logical identity that is assigned once and supplied from outside the domain.
- A project identifier is a UUID version 7 (RFC 9562). `ProjectId` accepts only the canonical lowercase textual form of a UUID v7. Any other value is rejected, including uppercase forms and other UUID versions. Values are not normalized.
- Accepting lowercase only is a project rule: RFC 9562 allows any letter case. The RFC 9562 variant is enforced together with the version, so the first digit of the fourth group must be `8`, `9`, `a` or `b`.
- The core never generates identifiers. It obtains them through the `ProjectIdSource` port, and it reads no timestamp and no ordering from them.
- The identity never depends on mutable attributes. Projects may share a display name, and renaming keeps the identity.
- Two `Project` instances denote the same project when their identities are equal.
- `ProjectName` trims surrounding whitespace and rejects blank names. No length, character-set or uniqueness rule applies.

## Workspace: project use cases

The application layer creates, reads and lists projects. Each use case is a function that receives its ports as explicit arguments and returns domain objects.

| Use case        | Input          | Result                                                                       |
| --------------- | -------------- | ---------------------------------------------------------------------------- |
| `createProject` | A display name | The new project, stored under an identifier taken from the identifier source |
| `getProject`    | A `ProjectId`  | The project with that identifier                                             |
| `listProjects`  | None           | Every stored project, with no ordering or pagination guarantee               |

Failures are thrown, never reported through a fabricated value:

| Error                      | Raised when                                                       |
| -------------------------- | ----------------------------------------------------------------- |
| `WorkspaceValidationError` | An input cannot become a valid domain value                       |
| `ProjectNotFoundError`     | `getProject` finds no project with the identifier                 |
| `DuplicateProjectIdError`  | The store already holds a project with the identifier being added |

`ProjectNotFoundError` and `DuplicateProjectIdError` are separate types and are not validation errors. Both carry the identifier as `projectId` and keep it out of their message.

### Ports

The Workspace module owns the ports its use cases need. They are expressed only in domain types. Their behavioral contracts are documented next to their definitions, in `src/workspace/application/project-id-source.ts` and `src/workspace/application/project-store.ts`, so that a future adapter can be tested against them. In summary:

`ProjectIdSource` supplies the identifier of each new project:

- Every call returns a `ProjectId`.
- A source never returns the same identifier twice.

`ProjectStore` holds projects:

- `add` stores a project. When a project with the same identifier is already stored, it fails with `DuplicateProjectIdError` and never overwrites.
- `findById` returns the project with the given identifier, or `undefined` when there is none.
- `list` returns every stored project exactly once, as a snapshot, in an unspecified order.

### Known limitations

- The use cases perform no authorization. They are not exposed through any transport and must not be until authorization exists.
- No adapter implements the ports. Their only implementations are in-memory test doubles that live in the test files and are not part of the build output.
- No real identifier generator is implemented.
- Listing is unbounded: it returns every stored project.

## Provisional choices

These are internal modeling choices made to keep the slice usable. They are not public contracts and may change when the related decisions are taken.

| Choice                                                                                                           | Pending decision                     |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Ports and use cases are synchronous, because their only implementations are in-memory test doubles               | Persistence adapter design (ADR-008) |
| Use cases are plain functions that receive their ports as arguments                                              | Composition root design              |
| `createProject` takes the display name as text, while `getProject` takes a `ProjectId`                           | Public contracts (ADR-016)           |
| `WorkspaceValidationError` codes and the `ProjectNotFoundError` and `DuplicateProjectIdError` types are internal | Public error mapping (ADR-016)       |
| Package name `@velltric/core`, private and unpublished                                                           | Package publishing names (ADR-015)   |
| Module-first folder layout                                                                                       | Detailed dependency graph (ADR-002)  |

Not implemented: identifier generation, persistence, authorization, use cases for renaming, deleting or archiving projects, references, authorized scope, sessions, configuration and any public API representation.
