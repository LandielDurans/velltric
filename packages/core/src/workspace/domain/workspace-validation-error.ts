/**
 * Reason a Workspace domain value was rejected.
 *
 * Provisional and internal: these codes are not a wire contract. Mapping
 * domain failures to public error representations is pending (ADR-016).
 */
export type WorkspaceValidationErrorCode =
  "invalid_project_id" | "invalid_project_name";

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
