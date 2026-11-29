import Database from "better-sqlite3";

import {
  DuplicateProjectIdError,
  Project,
  ProjectId,
  ProjectName,
  type ProjectStore,
  WorkspaceValidationError,
} from "@velltric/core";

import { StoredProjectIntegrityError } from "./project-database-errors.js";

/**
 * `ProjectStore` on the Workspace database. It is created by
 * `SqliteWorkspaceDatabase`, which owns the connection.
 */
export class SqliteProjectStore implements ProjectStore {
  readonly #insert: Database.Statement<[string, string]>;
  readonly #selectById: Database.Statement<[string]>;
  readonly #selectAll: Database.Statement<[]>;

  constructor(database: Database.Database) {
    this.#insert = database.prepare(
      "INSERT INTO projects (id, name) VALUES (?, ?)",
    );
    this.#selectById = database.prepare(
      "SELECT id, name FROM projects WHERE id = ?",
    );
    this.#selectAll = database.prepare("SELECT id, name FROM projects");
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
