import Database from "better-sqlite3";

import {
  DuplicateReferenceIdError,
  PrimaryReferenceExistsError,
  ProjectId,
  ProjectNotFoundError,
  Reference,
  ReferenceId,
  referenceRoleFrom,
  type ReferenceStore,
  ReferenceUrl,
  type UrlParser,
  WorkspaceValidationError,
} from "@velltric/core";

import { StoredReferenceIntegrityError } from "./project-database-errors.js";

/**
 * `ReferenceStore` on the Workspace database. It is created by
 * `SqliteWorkspaceDatabase`, which owns the connection.
 *
 * The primary-reference rule is enforced by a unique index, so the check and
 * the insertion form one step.
 */
export class SqliteReferenceStore implements ReferenceStore {
  readonly #urlParser: UrlParser;
  readonly #insert: Database.Statement<[string, string, string, string]>;
  readonly #selectByProject: Database.Statement<[string]>;

  constructor(database: Database.Database, urlParser: UrlParser) {
    this.#urlParser = urlParser;
    this.#insert = database.prepare(
      "INSERT INTO project_references (id, project_id, role, url) VALUES (?, ?, ?, ?)",
    );
    this.#selectByProject = database.prepare(
      "SELECT id, project_id, role, url FROM project_references WHERE project_id = ?",
    );
  }

  addReference(reference: Reference): void {
    try {
      this.#insert.run(
        reference.id.value,
        reference.projectId.value,
        reference.role,
        reference.url.value,
      );
    } catch (error) {
      if (error instanceof Database.SqliteError) {
        if (error.code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
          throw new DuplicateReferenceIdError(reference.id);
        }
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          throw new PrimaryReferenceExistsError(reference.projectId);
        }
        if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
          throw new ProjectNotFoundError(reference.projectId);
        }
      }

      throw error;
    }
  }

  listReferences(projectId: ProjectId): readonly Reference[] {
    return this.#selectByProject
      .all(projectId.value)
      .map((row: unknown) => this.#referenceFromRow(row));
  }

  #referenceFromRow(row: unknown): Reference {
    if (
      typeof row !== "object" ||
      row === null ||
      !("id" in row) ||
      !("project_id" in row) ||
      !("role" in row) ||
      !("url" in row) ||
      typeof row.id !== "string" ||
      typeof row.project_id !== "string" ||
      typeof row.role !== "string" ||
      typeof row.url !== "string"
    ) {
      throw new StoredReferenceIntegrityError();
    }

    try {
      const url = ReferenceUrl.from(row.url, this.#urlParser.parse(row.url));

      // A stored URL is always written in normalized form.
      if (url.value !== row.url) {
        throw new StoredReferenceIntegrityError();
      }

      return Reference.create({
        id: ReferenceId.from(row.id),
        projectId: ProjectId.from(row.project_id),
        role: referenceRoleFrom(row.role),
        url,
      });
    } catch (error) {
      if (error instanceof WorkspaceValidationError) {
        throw new StoredReferenceIntegrityError({ cause: error });
      }

      throw error;
    }
  }
}
