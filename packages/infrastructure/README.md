# @velltric/infrastructure

Infrastructure adapters for Velltric. They implement the ports defined by `@velltric/core` and may use Node.js APIs and native dependencies.

The dependency points one way only:

- This package imports `@velltric/core` through its public entry point. ESLint rejects deep imports into the core.
- The core never imports this package. ESLint rejects that import in `packages/core/src`.
- The package resolves `@velltric/core` to its built output, so `pnpm run build` runs before linting, type checking and tests.

## Implemented

| Export                                                         | Implements          | Notes                                                                         |
| -------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------- |
| `SqliteWorkspaceDatabase`                                      |                     | Owns the SQLite connection and schema; offers `projects` and `references`     |
| `SqliteProjectStore` (type)                                    | `ProjectStore`      | `SqliteWorkspaceDatabase.projects`                                            |
| `SqliteReferenceStore` (type)                                  | `ReferenceStore`    | `SqliteWorkspaceDatabase.references`                                          |
| `RandomUuidV7ProjectIdSource`                                  | `ProjectIdSource`   | `randomUUIDv7()` from `node:crypto`; each value goes through `ProjectId.from` |
| `RandomUuidV7ReferenceIdSource`                                | `ReferenceIdSource` | The same, through `ReferenceId.from`                                          |
| `WhatwgUrlParser`                                              | `UrlParser`         | The WHATWG `URL` class of Node.js; never contacts the URL                     |
| `IncompatibleProjectDatabaseError`                             |                     | A database was refused when opening it                                        |
| `StoredProjectIntegrityError`, `StoredReferenceIntegrityError` |                     | A stored row is not a valid domain value                                      |

## SQLite Workspace database

`SqliteWorkspaceDatabase.open(location)` opens the database and `close()` releases it. The caller always supplies the location: a file path or `:memory:`. Foreign keys are enforced.

Schema version 2:

```sql
CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE project_references (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  role TEXT NOT NULL CHECK (role IN ('primary', 'complementary')),
  url TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX project_references_one_primary
  ON project_references (project_id) WHERE role = 'primary';
CREATE INDEX project_references_by_project ON project_references (project_id);
```

Opening a database runs in one immediate transaction:

- An empty database receives the whole schema and `PRAGMA user_version = 2`.
- A database at schema version 1 is upgraded to version 2 by adding the references table and its indexes, but only when it holds exactly the version 1 schema (the `projects` table and its primary-key index) and no application identifier; otherwise it is refused as `not_a_project_database`. Its projects are kept.
- A database at schema version 2 is used as it is and not modified.
- A database at a higher schema version is refused with `IncompatibleProjectDatabaseError` (`newer_schema_version`).
- A database at schema version 0 that already holds other objects, at a negative schema version, or with an application identifier is refused with `IncompatibleProjectDatabaseError` (`not_a_project_database`).
- A blank location is rejected before anything is opened.
- A refused database is left unmodified, and the connection is closed before the error is thrown.

## Stores

- Both stores honor the contracts documented in `@velltric/core`.
- **Projects:** a primary-key violation becomes `DuplicateProjectIdError`.
- **References:**
  - a primary-key violation becomes `DuplicateReferenceIdError`;
  - a second primary reference violates the unique index and becomes `PrimaryReferenceExistsError`, so the check and the insertion form one step;
  - a foreign-key violation becomes `ProjectNotFoundError`;
  - `listReferences` reads only the given project.
- **Rows are rebuilt** with the core's value objects. A reference URL is parsed again and must equal its stored normalized form. An invalid row raises `StoredProjectIntegrityError` or `StoredReferenceIntegrityError`, keeping the domain failure as `cause`. Listing fails instead of skipping the row.
- **Statements** are prepared once, and values are always bound, never written into SQL.
- **Error messages** never include the database location or stored values.

## Tests

- **Contract suites.** `project-store-contract.test-support.ts` and `reference-store-contract.test-support.ts` turn the observable statements of the two store contracts into test suites. They run against an in-memory database and a file database.
- **Database tests:**
  - reopening a file database;
  - the creation of version 2;
  - the upgrade from version 1 with its projects kept;
  - reopening version 2 without modification;
  - the refusal rules;
  - corrupted rows;
  - the role check of the database.
- **Adapter tests:** the URL parser and both identifier sources.
- **Clean-up.** File databases live in a temporary directory per test. Every connection a test opens, including opens expected to fail, is registered and closed in `afterEach`, before the directory is removed.

## Provisional choices

| Choice                                                                             | Pending decision                   |
| ---------------------------------------------------------------------------------- | ---------------------------------- |
| Default rollback journal; no WAL mode, busy timeout left at the driver default     | Database topology (ADR-008)        |
| Schema versions handled inline (one upgrade step); no migration framework          | Data model evolution (ADR-009)     |
| Infrastructure failures of the driver itself are thrown as the driver reports them | Error mapping (ADR-016)            |
| Package name `@velltric/infrastructure`, private and unpublished                   | Package publishing names (ADR-015) |

## Limitations

- No test fails if the schema preparation is moved out of its transaction. Atomicity rests on the code structure and on a test showing that SQLite rolls back the schema and its version together.
- The database is not designed for several processes writing the same file at once.
- A foreign database at schema version 2 with tables of the same names is not detected: it is used as its own. At version 1, only the exact Velltric schema is upgraded.
- Only Linux has been exercised locally. Windows is validated by CI.
