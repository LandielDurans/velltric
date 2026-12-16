import Database from "better-sqlite3";

import { IncompatibleProjectDatabaseError } from "./project-database-errors.js";

/** Schema version written by this code to `PRAGMA user_version`. */
export const schemaVersion = 8;

// Version 1: projects.
const createProjects = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL
  ) STRICT
`;

// Version 2: references of projects, at most one primary per project.
const createReferences = `
  CREATE TABLE project_references (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    role TEXT NOT NULL CHECK (role IN ('primary', 'complementary')),
    url TEXT NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX project_references_one_primary
    ON project_references (project_id) WHERE role = 'primary';
  CREATE INDEX project_references_by_project
    ON project_references (project_id);
`;

// Version 3: scope grants, one per project, origin and path prefix. The unique
// constraint also serves lookups by project.
const createScopeGrants = `
  CREATE TABLE scope_grants (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    origin TEXT NOT NULL,
    path_prefix TEXT NOT NULL,
    allow_private_network INTEGER NOT NULL
      CHECK (allow_private_network IN (0, 1)),
    UNIQUE (project_id, origin, path_prefix)
  ) STRICT
`;

// Version 4: snapshots of pages and their evidence. An evidence record belongs
// to its snapshot's project, which the composite foreign key enforces.
const createCaptures = `
  CREATE TABLE snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    url TEXT NOT NULL,
    viewport_width INTEGER NOT NULL CHECK (viewport_width > 0),
    viewport_height INTEGER NOT NULL CHECK (viewport_height > 0),
    captured_at TEXT NOT NULL,
    complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
    limitations TEXT NOT NULL CHECK (json_valid(limitations)),
    UNIQUE (id, project_id)
  ) STRICT;
  CREATE INDEX snapshots_by_project ON snapshots (project_id, captured_at);
  CREATE TABLE evidence (
    id TEXT PRIMARY KEY NOT NULL,
    snapshot_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('screenshot', 'dom', 'css')),
    media_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    UNIQUE (snapshot_id, kind),
    FOREIGN KEY (snapshot_id, project_id) REFERENCES snapshots (id, project_id)
  ) STRICT;
`;

// Version 5: blueprints, at most one per snapshot and in its project, which
// the composite foreign key enforces. The content is the blueprint as JSON,
// at most 256 KiB.
const createBlueprints = `
  CREATE TABLE blueprints (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL UNIQUE,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    kind TEXT NOT NULL,
    derived_at TEXT NOT NULL,
    content TEXT NOT NULL
      CHECK (json_valid(content) AND length(CAST(content AS BLOB)) <= 262144),
    FOREIGN KEY (snapshot_id, project_id) REFERENCES snapshots (id, project_id)
  ) STRICT;
  CREATE INDEX blueprints_by_project ON blueprints (project_id);
`;

// Version 6: jobs. A job's target keeps no query string or fragment; its
// result and limitations are JSON.
const createJobs = `
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('scan')),
    profile TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'cancelling',
      'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
    stage TEXT CHECK (stage IN ('navigating', 'capturing')),
    target_url TEXT NOT NULL,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    result TEXT CHECK (json_valid(result)),
    error TEXT,
    limitations TEXT NOT NULL CHECK (json_valid(limitations))
  ) STRICT;
  CREATE INDEX jobs_by_project ON jobs (project_id, created_at);
`;

// Version 7: the viewports a job observes, as a JSON list of names or
// sizes. A job stored before it observed desktop only, or, when its result
// lists captures, the viewports it captured, in their order.
const addJobViewports = `
  ALTER TABLE jobs ADD COLUMN viewports TEXT NOT NULL DEFAULT '["desktop"]'
    CHECK (json_valid(viewports));
  UPDATE jobs SET viewports = (
    SELECT json_group_array(json_extract(value, '$.viewport') ORDER BY key)
    FROM json_each(jobs.result, '$.captures')
  ) WHERE json_type(result, '$.captures') = 'array';
`;

// Version 8: the section a snapshot or a job is restricted to, as a CSS
// selector, or NULL for the whole page, which every one stored before is.
const addSections = `
  ALTER TABLE snapshots ADD COLUMN section TEXT;
  ALTER TABLE jobs ADD COLUMN section TEXT;
`;

/** The statements that bring schema version `index` to version `index + 1`. */
const upgradeSteps: readonly string[] = [
  createProjects,
  createReferences,
  createScopeGrants,
  createCaptures,
  createBlueprints,
  createJobs,
  addJobViewports,
  addSections,
];

/**
 * Brings the database to the current schema version. Runs inside the caller's
 * immediate transaction, so every change below commits or rolls back as one.
 *
 * - Version 8 is used as it is.
 * - Version 1 to 7 is upgraded to version 8 by adding the missing tables and
 *   columns, but only when the database holds exactly the schema this code
 *   wrote at that version and no application identifier.
 * - An empty database receives the whole schema at version 8.
 * - A higher version is refused as `newer_schema_version`.
 * - Any other version, a version 0 database with other objects, or one with
 *   an application identifier is refused as `not_a_project_database`.
 * - A refused database is left unmodified.
 */
export function prepareSchema(database: Database.Database): void {
  const version = database.pragma("user_version", { simple: true });

  if (version === schemaVersion) {
    return;
  }

  if (typeof version !== "number") {
    throw new IncompatibleProjectDatabaseError("not_a_project_database");
  }

  if (version > schemaVersion) {
    throw new IncompatibleProjectDatabaseError("newer_schema_version");
  }

  const applicationId = database.pragma("application_id", { simple: true });

  // Upgrade only the exact schema written by this code; anything else that
  // claims a known version, or that is not empty at version 0, is foreign and
  // stays untouched.
  if (
    version < 0 ||
    applicationId !== 0 ||
    schemaObjects(database).join("\n") !== expectedObjects(version).join("\n")
  ) {
    throw new IncompatibleProjectDatabaseError("not_a_project_database");
  }

  for (const step of upgradeSteps.slice(version)) {
    database.exec(step);
  }
  database.pragma(`user_version = ${String(schemaVersion)}`);
}

/** Compares SQL ignoring whitespace and letter case. */
function comparable(sql: string): string {
  return sql.replace(/\s+/g, "").toLowerCase();
}

/**
 * The objects of a schema as comparable lines: type, name, table and SQL. The
 * indexes SQLite adds for keys have no SQL.
 */
function schemaObjects(database: Database.Database): string[] {
  const rows: unknown[] = database
    .prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name",
    )
    .all();

  return rows.map((row) => {
    if (
      typeof row !== "object" ||
      row === null ||
      !("type" in row) ||
      !("name" in row) ||
      !("tbl_name" in row) ||
      !("sql" in row)
    ) {
      return "";
    }

    const sql = typeof row.sql === "string" ? comparable(row.sql) : "";
    return JSON.stringify([row.type, row.name, row.tbl_name, sql]);
  });
}

/** The objects this code creates for schema `version`, built in memory. */
function expectedObjects(version: number): string[] {
  const reference = new Database(":memory:");

  try {
    for (const step of upgradeSteps.slice(0, version)) {
      reference.exec(step);
    }
    return schemaObjects(reference);
  } finally {
    reference.close();
  }
}
