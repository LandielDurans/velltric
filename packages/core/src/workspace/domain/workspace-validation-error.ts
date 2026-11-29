/**
 * Reason a Workspace domain value was rejected.
 *
 * Provisional and internal: these codes are not a wire contract. Mapping
 * domain failures to public error representations is pending (ADR-016).
 */
export type WorkspaceValidationErrorCode =
  | "invalid_project_id"
  | "invalid_project_name"
  | "invalid_reference_id"
  | "invalid_reference_role"
  | "invalid_reference_url"
  | "invalid_scope_grant_id"
  | "invalid_scope_origin"
  | "invalid_scope_path_prefix";

/**
 * Raised when an input cannot become a valid Workspace domain value.
 *
 * Messages never include the rejected input.
 */
export class WorkspaceValidationError extends Error {
  readonly code: WorkspaceValidationErrorCode;

  constructor(code: WorkspaceValidationErrorCode, message: string) {
    super(message);
    this.name = "WorkspaceValidationError";
    this.code = code;
  }
}
