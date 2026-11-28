# @velltric/infrastructure

Infrastructure adapters for Velltric. They implement the ports defined by `@velltric/core` and may use Node.js APIs and native dependencies.

The dependency points one way only:

- This package imports `@velltric/core` through its public entry point. ESLint rejects deep imports into the core.
- The core never imports this package. ESLint rejects that import in `packages/core/src`.
- The package resolves `@velltric/core` to its built output, so `pnpm run build` runs before linting, type checking and tests.

## Implemented

| Export                             | Implements        | Notes                                                                         |
| ---------------------------------- | ----------------- | ----------------------------------------------------------------------------- |
| `SqliteProjectStore`               | `ProjectStore`    | SQLite through `better-sqlite3` 13.2.0                                        |
| `RandomUuidV7ProjectIdSource`      | `ProjectIdSource` | `randomUUIDv7()` from `node:crypto`; each value goes through `ProjectId.from` |
| `IncompatibleProjectDatabaseError` |                   | A database was refused when opening the store                                 |
| `StoredProjectIntegrityError`      |                   | A stored row is not a valid domain value                                      |

## SQLite project store

`SqliteProjectStore.open(location)` opens the database and `close()` releases it. The caller always supplies the location: a file path or `:memory:`. There is no default data directory, environment variable or configuration file.

Schema version 1 holds one table:

```sql
CREATE TABLE projects (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL
) STRICT
```

Opening a database:

- An empty database receives the table and `PRAGMA user_version = 1` in one transaction.
- A database at schema version 1 is used as it is.
- A database at a higher schema version is refused with `IncompatibleProjectDatabaseError` (`newer_schema_version`).
- A database at schema version 0 that already holds other objects, at a negative schema version, or with an application identifier is refused with `IncompatibleProjectDatabaseError` (`not_a_project_database`).
- A blank location is rejected before anything is opened.
- A refused database is left unmodified, and the connection is closed before the error is thrown.

Behavior:

- The store honors the `ProjectStore` contract documented in `@velltric/core`.
- A primary-key violation becomes `DuplicateProjectIdError`. Duplicates are not detected with a prior read.
- Rows are rebuilt with `ProjectId.from` and `ProjectName.from`. An invalid row raises `StoredProjectIntegrityError`, keeping the domain failure as `cause`. `list` fails instead of skipping the row.
- Statements are prepared once and values are always bound, never written into SQL.
- Error messages never include the database location or stored values.

## Tests

`project-store-contract.test-support.ts` turns the observable statements of the `ProjectStore` contract into a test suite. It runs against an in-memory database and a file database. Other tests cover reopening a file database, the schema version checks, corrupted rows and the identifier source.

File databases live in a temporary directory per test. Every connection and store a test opens, including opens expected to fail, is registered and closed in `afterEach`, before the directory is removed.

## Provisional choices

| Choice                                                                             | Pending decision                   |
| ---------------------------------------------------------------------------------- | ---------------------------------- |
| Default rollback journal; no WAL mode, busy timeout left at the driver default     | Database topology (ADR-008)        |
| One schema version, handled inline; no migration framework                         | Data model evolution (ADR-009)     |
| Infrastructure failures of the driver itself are thrown as the driver reports them | Error mapping (ADR-016)            |
| Package name `@velltric/infrastructure`, private and unpublished                   | Package publishing names (ADR-015) |

## Limitations

- Nothing wires the use cases to these implementations: there is no composition root yet.
- No test fails if the schema bootstrap is moved out of its transaction. Atomicity rests on the code structure and on a test showing that SQLite rolls back the schema and its version together.
- The store is not designed for several processes writing the same file at once.
- A foreign database that already has schema version 1 and a `projects` table is not detected: the store uses it as its own.
- Only Linux has been exercised locally. Windows is validated by CI.
