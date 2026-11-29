# ADR-008 — Hybrid persistence

## Context

Structured knowledge and binary artifacts have different storage needs.

## Decision or proposed direction

Use SQLite and filesystem artifact store; adaptive retention and last-valid replacement. Keep sensitive session material separate.

Decided for project persistence:

- The SQLite driver is `better-sqlite3`, pinned to version 13.2.0.
- Project identifiers are generated with `randomUUIDv7()` from `node:crypto`. No dependency is added for identifier generation.
- The caller always supplies the database location: a file path or `:memory:`. No default data directory, environment variable, or configuration file is introduced.
- Projects are stored in one `STRICT` table with the identifier as primary key and the display name as non-null text. The schema version is tracked with `PRAGMA user_version`. A database whose schema version is higher than the code supports is refused, never modified.
- A stored row that is no longer a valid domain value is reported with a dedicated infrastructure error. It is never surfaced as `WorkspaceValidationError`, `ProjectNotFoundError` or `DuplicateProjectIdError`, and `list` never skips it silently.

Decided for the data directory:

- Resolution, first match wins: the `--data-dir` option; the `VELLTRIC_DATA_DIR` environment variable; on Linux `$XDG_DATA_HOME/velltric`, or `~/.local/share/velltric` when `XDG_DATA_HOME` is unset or not absolute; on Windows `%LOCALAPPDATA%\Velltric`. Relative explicit values resolve against the current directory. Other platforms are refused.
- Fixed file names inside it: `velltric.db` (project store), `daemon.json` (daemon state), `daemon.lock` (instance lock).

Decided for schema version 2:

- Schema version 2 adds a `STRICT` `project_references` table, with a foreign key to `projects` and a partial unique index that allows one primary reference per project. Foreign keys are enforced.
- A version 1 database is upgraded to version 2 in the same immediate transaction that checks it, and only when it holds exactly the version 1 schema and no application identifier; anything else is refused unmodified. An empty database is created directly at version 2. The refusal rules for newer and foreign databases are unchanged.

## Consequences

Flexible storage; cross-store consistency and cleanup require design.

## Outstanding work

CAS/SHA-256 details, database topology, backup, retention and recovery pending ratification.
