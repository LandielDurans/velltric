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
- Fixed file names inside it: `velltric.db` (project store), `daemon.json` (daemon state), `daemon-admin.json` (admin credential, see ADR-012), `daemon.lock` (instance lock).

Decided for schema version 2:

- Schema version 2 adds a `STRICT` `project_references` table, with a foreign key to `projects` and a partial unique index that allows one primary reference per project. Foreign keys are enforced.
- A version 1 database is upgraded to version 2 in the same immediate transaction that checks it, and only when it holds exactly the version 1 schema and no application identifier; anything else is refused unmodified. An empty database is created directly at version 2. The refusal rules for newer and foreign databases are unchanged.

Decided for schema version 3:

- Schema version 3 adds a `STRICT` `scope_grants` table: identifier, project foreign key, origin, path prefix and an `allow_private_network` integer restricted to 0 or 1, unique on project, origin and path prefix. The unique constraint makes the duplicate check and the insertion one step.
- A database at version 1 or 2 is upgraded to version 3 in the same immediate transaction that checks it, and only when it holds exactly the schema this code wrote at that version and no application identifier. The expected schema is built in an in-memory database from the same statements and compared object by object. An empty database is created directly at version 3. The refusal rules for newer and foreign databases are unchanged.
- A stored grant whose origin or prefix is not a valid, normalized domain value is reported with `StoredScopeGrantIntegrityError`, never skipped.

Decided for evidence (VLT-FND-012):

- Evidence content is stored once, content-addressed by the SHA-256 of its sanitized bytes, under `artifacts/sha256/<first two hex digits>/<digest>` in the data directory, with mode `0o600` under `0o700` directories on Linux. A file is written to a temporary name, synced and renamed, and published before the database rows that refer to it are committed. Temporary files left by an interrupted publication are removed at start; content that no longer matches its digest is refused when read.
- Schema version 4 adds `STRICT` tables `snapshots` and `evidence`; a composite foreign key keeps every evidence record in its snapshot's project. Versions 1 to 3 are upgraded only when they hold exactly the schema this code wrote at that version.
- Deletion and reclamation are decided below (VLT-FND-016).

Decided for blueprints (VLT-FND-013):

- Schema version 5 adds a `STRICT` table `blueprints`: identifier, project, snapshot (unique), schema version, kind, derivation time and the content as JSON, checked with `json_valid` and limited to 256 KiB. A composite foreign key keeps a blueprint in its snapshot's project. A blueprint is written in the same transaction as its snapshot and evidence. Content is validated against the blueprint schema when read, and must agree with the columns it is found by; a stored blueprint that fails is reported with `StoredSnapshotIntegrityError`, never skipped. Version 4 is upgraded only when it holds exactly the schema this code wrote.

Decided for jobs (VLT-FND-014):

- Schema version 6 adds a `STRICT` table `jobs`: identifier, project, session, kind (`scan`), profile, state, stage, target URL without query string or fragment, creation, start and finish times, result and limitations as JSON, and error code. A row is validated when read, including the agreement between state, times, result and error, and a stored job that fails is reported with `StoredJobIntegrityError`. Version 5 is upgraded only when it holds exactly the schema this code wrote. Jobs are deleted with their project.

Decided for analysis profiles (VLT-ANL-002):

- Schema version 7 adds the column `viewports` to `jobs`: the job's plan, a JSON list of viewport names or sizes. The upgrade gives a job stored before the viewports its result captured, in order, or `["desktop"]` when its result lists no captures; the viewports a job of VLT-ANL-001 failed at were never recorded, so its plan lacks them. Version 6 is upgraded only when it holds exactly the schema this code wrote. A row is validated against its profile: `quick` and `deep` have their own plans, `custom` one to three distinct viewports in order, each capture of its result is at a later viewport of the plan than the one before, and a `completed` job captured every viewport of its plan. A row with the retired `basic` profile reads as `quick` when its plan is `["desktop"]` and as `custom` otherwise; its profile is not rewritten.

Decided for deletion and storage reclamation (VLT-FND-016):

- Deleting a project removes it with its references, scope grants, snapshots, evidence records, blueprints and jobs in one transaction. It is refused while the project has an open session or an unfinished job.
- Deleting a snapshot removes it with its evidence records and blueprint in one transaction. Jobs whose result names it keep their record, whose identifiers then answer `404`.
- After a deletion commits, the content its evidence referred to is removed when no remaining evidence record refers to it. Because content is shared by digest and a capture publishes before it records, a publication and a release of the same digest never run at the same time, and content published in the last ten minutes, by this process or by the file's time, is kept. A removal never fails a deletion, and the start-up sweep never fails a start: what is left is removed at a later start, when the daemon removes every content no record refers to before it serves.
- There is no automatic retention: nothing is deleted unless the person asks. The service status reports the stored projects, snapshots, evidence files and their bytes, and the database's bytes. Adaptive retention stays open for the Knowledge increment.

## Consequences

Flexible storage; cross-store consistency and cleanup require design.

## Outstanding work

CAS/SHA-256 details, database topology, backup, retention and recovery pending ratification.
