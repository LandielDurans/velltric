import Database from "better-sqlite3";

import {
  ProjectId,
  ProjectNotFoundError,
  ScopeGrant,
  ScopeGrantExistsError,
  ScopeGrantId,
  type ScopeGrantStore,
  ScopeOrigin,
  ScopePathPrefix,
  type UrlParser,
  WorkspaceValidationError,
} from "@velltric/core";

import { StoredScopeGrantIntegrityError } from "./project-database-errors.js";

/**
 * `ScopeGrantStore` on the Workspace database. It is created by
 * `SqliteWorkspaceDatabase`, which owns the connection.
 *
 * A unique constraint on project, origin and path prefix makes the duplicate
 * check and the insertion one step. A duplicate grant identifier is reported
 * as the driver reports it.
 */
export class SqliteScopeGrantStore implements ScopeGrantStore {
  readonly #urlParser: UrlParser;
  readonly #insert: Database.Statement<
    [string, string, string, string, number]
  >;
  readonly #selectByProject: Database.Statement<[string]>;
  readonly #delete: Database.Statement<[string, string]>;

  constructor(database: Database.Database, urlParser: UrlParser) {
    this.#urlParser = urlParser;
    this.#insert = database.prepare(
      "INSERT INTO scope_grants (id, project_id, origin, path_prefix, allow_private_network) VALUES (?, ?, ?, ?, ?)",
    );
    this.#selectByProject = database.prepare(
      "SELECT id, project_id, origin, path_prefix, allow_private_network FROM scope_grants WHERE project_id = ?",
    );
    this.#delete = database.prepare(
      "DELETE FROM scope_grants WHERE project_id = ? AND id = ?",
    );
  }

  addGrant(grant: ScopeGrant): void {
    try {
      this.#insert.run(
        grant.id.value,
        grant.projectId.value,
        grant.origin.value,
        grant.pathPrefix.value,
        grant.allowPrivateNetwork ? 1 : 0,
      );
    } catch (error) {
      if (error instanceof Database.SqliteError) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          throw new ScopeGrantExistsError(grant.projectId);
        }
        if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
          throw new ProjectNotFoundError(grant.projectId);
        }
      }

      throw error;
    }
  }

  listGrants(projectId: ProjectId): readonly ScopeGrant[] {
    return this.#selectByProject
      .all(projectId.value)
      .map((row: unknown) => this.#grantFromRow(row));
  }

  removeGrant(projectId: ProjectId, grantId: ScopeGrantId): boolean {
    return this.#delete.run(projectId.value, grantId.value).changes > 0;
  }

  #grantFromRow(row: unknown): ScopeGrant {
    if (
      typeof row !== "object" ||
      row === null ||
      !("id" in row) ||
      !("project_id" in row) ||
      !("origin" in row) ||
      !("path_prefix" in row) ||
      !("allow_private_network" in row) ||
      typeof row.id !== "string" ||
      typeof row.project_id !== "string" ||
      typeof row.origin !== "string" ||
      typeof row.path_prefix !== "string" ||
      (row.allow_private_network !== 0 && row.allow_private_network !== 1)
    ) {
      throw new StoredScopeGrantIntegrityError();
    }

    try {
      const origin = ScopeOrigin.from(
        row.origin,
        this.#urlParser.parse(row.origin),
      );
      const pathPrefix = ScopePathPrefix.from(row.path_prefix);

      // Origins and prefixes are always written in normalized form.
      if (origin.value !== row.origin || pathPrefix.value !== row.path_prefix) {
        throw new StoredScopeGrantIntegrityError();
      }

      return ScopeGrant.create({
        id: ScopeGrantId.from(row.id),
        projectId: ProjectId.from(row.project_id),
        origin,
        pathPrefix,
        allowPrivateNetwork: row.allow_private_network === 1,
      });
    } catch (error) {
      if (error instanceof WorkspaceValidationError) {
        throw new StoredScopeGrantIntegrityError({ cause: error });
      }

      throw error;
    }
  }
}
