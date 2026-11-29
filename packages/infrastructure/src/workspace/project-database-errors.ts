/**
 * Reason a database was refused when opening a project store.
 *
 * - `newer_schema_version`: the database was written by a newer schema
 *   version than this code supports.
 * - `not_a_project_database`: the database does not belong to this store. It
 *   has an unexpected schema version, an application identifier, or no schema
 *   version but other objects.
 */
export type IncompatibleProjectDatabaseReason =
  "newer_schema_version" | "not_a_project_database";

/**
 * Raised when a project store refuses to open a database. The database is
 * left exactly as it was.
 *
 * The message never includes the database location or its content.
 */
export class IncompatibleProjectDatabaseError extends Error {
  readonly reason: IncompatibleProjectDatabaseReason;

  constructor(reason: IncompatibleProjectDatabaseReason) {
    super(
      reason === "newer_schema_version"
        ? "The project database uses a newer schema version than this code supports."
        : "The database is not a Velltric project database.",
    );
    this.name = "IncompatibleProjectDatabaseError";
    this.reason = reason;
  }
}

/**
 * Raised when a stored project row is not a valid domain value.
 *
 * It is never one of the Workspace failures (`WorkspaceValidationError`,
 * `ProjectNotFoundError`, `DuplicateProjectIdError`). Its message never
 * includes the stored values; the domain failure, when there is one, is kept
 * as `cause`.
 */
export class StoredProjectIntegrityError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("A stored project is not a valid domain value.", options);
    this.name = "StoredProjectIntegrityError";
  }
}

/**
 * Raised when a stored reference row is not a valid domain value, or its URL
 * is not in normalized form. It is never one of the Workspace failures. Its
 * message never includes the stored values; the domain failure, when there is
 * one, is kept as `cause`.
 */
export class StoredReferenceIntegrityError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("A stored reference is not a valid domain value.", options);
    this.name = "StoredReferenceIntegrityError";
  }
}

/**
 * Raised when a stored scope grant row is not a valid domain value, or its
 * origin or path prefix is not in normalized form. It is never one of the
 * Workspace failures. Its message never includes the stored values; the
 * domain failure, when there is one, is kept as `cause`.
 */
export class StoredScopeGrantIntegrityError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("A stored scope grant is not a valid domain value.", options);
    this.name = "StoredScopeGrantIntegrityError";
  }
}
