import Database from "better-sqlite3";

import {
  DuplicateProjectIdError,
  Project,
  ProjectId,
  ProjectName,
  type ProjectStore,
  WorkspaceValidationError,
} from "@velltric/core";

import {
  IncompatibleProjectDatabaseError,
  StoredProjectIntegrityError,
} from "./project-database-errors.js";

/** Schema version written by this code to `PRAGMA user_version`. */
const schemaVersion = 1;

const createSchema = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL
  ) STRICT
`;

/**
 * `ProjectStore` backed by SQLite through `better-sqlite3`.
 *
 * Open it with `SqliteProjectStore.open` and release it with `close`. The
 * caller always supplies the database location: a file path or `:memory:`.
 */
export class SqliteProjectStore implements ProjectStore {
  readonly #database: Database.Database;
  readonly #insert: Database.Statement<[string, string]>;
  readonly #selectById: Database.Statement<[string]>;
  readonly #selectAll: Database.Statement<[]>;

  private constructor(database: Database.Database) {
    this.#database = database;
    this.#insert = database.prepare(
      "INSERT INTO projects (id, name) VALUES (?, ?)",
    );
    this.#selectById = database.prepare(
      "SELECT id, name FROM projects WHERE id = ?",
    );
    this.#selectAll = database.prepare("SELECT id, name FROM projects");
  }

  /**
   * Opens the project database at `location`.
   *
   * - An empty database receives the schema and `PRAGMA user_version = 1` in
   *   one transaction.
   * - A database with schema version 1 is used as it is.
   * - A database with a higher schema version is refused with
   *   `IncompatibleProjectDatabaseError` (`newer_schema_version`).
   * - A database with any other schema version, with schema version 0 but
   *   other objects, or with an application identifier, is refused with
   *   `IncompatibleProjectDatabaseError` (`not_a_project_database`).
   * - A refused database is left unmodified.
   *
   * A blank location is rejected before anything is opened. The connection is
   * closed again whenever opening fails.
   */
  static open(location: string): SqliteProjectStore {
    if (location.trim().length === 0) {
      throw new TypeError("A database location is required.");
    }

    const database = new Database(location);

    try {
      database
        .transaction(() => {
          prepareSchema(database);
        })
        .immediate();

      return new SqliteProjectStore(database);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  add(project: Project): void {
    try {
      this.#insert.run(project.id.value, project.name.value);
    } catch (error) {
      if (
        error instanceof Database.SqliteError &&
        error.code === "SQLITE_CONSTRAINT_PRIMARYKEY"
      ) {
        throw new DuplicateProjectIdError(project.id);
      }

      throw error;
    }
  }

  findById(id: ProjectId): Project | undefined {
    const row: unknown = this.#selectById.get(id.value);

    return row === undefined ? undefined : projectFromRow(row);
  }

  list(): readonly Project[] {
    return this.#selectAll.all().map((row: unknown) => projectFromRow(row));
  }

  /** Closes the database connection. The store cannot be used afterwards. */
  close(): void {
    this.#database.close();
  }
}

function prepareSchema(database: Database.Database): void {
  const version = database.pragma("user_version", { simple: true });

  if (version === schemaVersion) {
    return;
  }

  if (typeof version === "number" && version > schemaVersion) {
    throw new IncompatibleProjectDatabaseError("newer_schema_version");
  }

  const objects = database
    .prepare("SELECT count(*) FROM sqlite_schema")
    .pluck()
    .get();
  const applicationId = database.pragma("application_id", { simple: true });

  if (version !== 0 || objects !== 0 || applicationId !== 0) {
    throw new IncompatibleProjectDatabaseError("not_a_project_database");
  }

  database.exec(createSchema);
  database.pragma(`user_version = ${String(schemaVersion)}`);
}

function projectFromRow(row: unknown): Project {
  if (
    typeof row !== "object" ||
    row === null ||
    !("id" in row) ||
    !("name" in row) ||
    typeof row.id !== "string" ||
    typeof row.name !== "string"
  ) {
    throw new StoredProjectIntegrityError();
  }

  try {
    return Project.create({
      id: ProjectId.from(row.id),
      name: ProjectName.from(row.name),
    });
  } catch (error) {
    if (error instanceof WorkspaceValidationError) {
      throw new StoredProjectIntegrityError({ cause: error });
    }

    throw error;
  }
}
