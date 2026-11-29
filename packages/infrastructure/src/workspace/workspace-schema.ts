import type Database from "better-sqlite3";

import { IncompatibleProjectDatabaseError } from "./project-database-errors.js";

/** Schema version written by this code to `PRAGMA user_version`. */
export const schemaVersion = 2;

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

/**
 * Brings the database to the current schema version. Runs inside the caller's
 * immediate transaction, so every change below commits or rolls back as one.
 *
 * - Version 2 is used as it is.
 * - Version 1 is upgraded to version 2 by adding the references table, but only
 *   when the database holds exactly the version 1 schema and no application
 *   identifier.
 * - An empty database receives the whole schema at version 2.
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

  if (typeof version === "number" && version > schemaVersion) {
    throw new IncompatibleProjectDatabaseError("newer_schema_version");
  }

  const applicationId = database.pragma("application_id", { simple: true });

  if (version === 1) {
    // Upgrade only the exact version 1 schema written by this code; anything
    // else that claims version 1 is foreign and stays untouched.
    if (applicationId !== 0 || !hasVersion1Schema(database)) {
      throw new IncompatibleProjectDatabaseError("not_a_project_database");
    }

    database.exec(createReferences);
    database.pragma(`user_version = ${String(schemaVersion)}`);
    return;
  }

  const objects = database
    .prepare("SELECT count(*) FROM sqlite_schema")
    .pluck()
    .get();

  if (version !== 0 || objects !== 0 || applicationId !== 0) {
    throw new IncompatibleProjectDatabaseError("not_a_project_database");
  }

  database.exec(createProjects);
  database.exec(createReferences);
  database.pragma(`user_version = ${String(schemaVersion)}`);
}

/** Compares SQL ignoring whitespace and letter case. */
function comparable(sql: string): string {
  return sql.replace(/\s+/g, "").toLowerCase();
}

/**
 * Whether the database holds exactly the version 1 schema: the `projects`
 * table as this code creates it and the index SQLite adds for its primary key.
 */
function hasVersion1Schema(database: Database.Database): boolean {
  const objects: unknown[] = database
    .prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name")
    .all();

  if (objects.length !== 2) {
    return false;
  }

  const [index, table] = objects;

  return (
    isSchemaObject(index, "index", "sqlite_autoindex_projects_1") &&
    index.sql === null &&
    isSchemaObject(table, "table", "projects") &&
    typeof table.sql === "string" &&
    comparable(table.sql) === comparable(createProjects)
  );
}

function isSchemaObject(
  value: unknown,
  type: string,
  name: string,
): value is { type: string; name: string; sql: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "name" in value &&
    "sql" in value &&
    value.type === type &&
    value.name === name
  );
}
