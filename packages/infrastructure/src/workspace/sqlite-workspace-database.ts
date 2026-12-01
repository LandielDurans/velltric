import Database from "better-sqlite3";

import { SqliteSnapshotStore } from "../capture/sqlite-snapshot-store.js";
import { SqliteJobStore } from "../jobs/sqlite-job-store.js";
import { SqliteProjectStore } from "./sqlite-project-store.js";
import { SqliteReferenceStore } from "./sqlite-reference-store.js";
import { SqliteScopeGrantStore } from "./sqlite-scope-grant-store.js";
import { WhatwgUrlParser } from "./whatwg-url-parser.js";
import { prepareSchema } from "./workspace-schema.js";

/**
 * The SQLite database of the Workspace module. It owns the connection, brings
 * the schema to the current version, and offers the stores of the module.
 *
 * Open it with `SqliteWorkspaceDatabase.open` and release it with `close`.
 * The caller always supplies the location: a file path or `:memory:`.
 */
export class SqliteWorkspaceDatabase {
  readonly #database: Database.Database;
  readonly projects: SqliteProjectStore;
  readonly references: SqliteReferenceStore;
  readonly scopeGrants: SqliteScopeGrantStore;
  readonly snapshots: SqliteSnapshotStore;
  readonly jobs: SqliteJobStore;

  private constructor(database: Database.Database) {
    this.#database = database;
    this.projects = new SqliteProjectStore(database);
    const urlParser = new WhatwgUrlParser();
    this.references = new SqliteReferenceStore(database, urlParser);
    this.scopeGrants = new SqliteScopeGrantStore(database, urlParser);
    this.snapshots = new SqliteSnapshotStore(database);
    this.jobs = new SqliteJobStore(database);
  }

  /**
   * Opens the database at `location` and prepares its schema in one immediate
   * transaction (see `prepareSchema`): an empty database is created at the
   * current version, versions 1 and 2 are upgraded, newer and foreign databases are
   * refused with `IncompatibleProjectDatabaseError` and left unmodified.
   *
   * Foreign keys are enforced. A blank location is rejected before anything is
   * opened, and the connection is closed again whenever opening fails.
   */
  static open(location: string): SqliteWorkspaceDatabase {
    if (location.trim().length === 0) {
      throw new TypeError("A database location is required.");
    }

    const database = new Database(location);

    try {
      database.pragma("foreign_keys = ON");

      // The stores prepare their statements inside the same transaction, so a
      // schema they cannot use rolls the preparation back as well.
      return database
        .transaction(() => {
          prepareSchema(database);
          return new SqliteWorkspaceDatabase(database);
        })
        .immediate();
    } catch (error) {
      database.close();
      throw error;
    }
  }

  /** Closes the connection. The stores cannot be used afterwards. */
  close(): void {
    this.#database.close();
  }
}
