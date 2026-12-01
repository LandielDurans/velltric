/** Reason a Capture domain value was rejected. Internal, like the Workspace codes. */
export type CaptureValidationErrorCode =
  | "invalid_session_id"
  | "invalid_snapshot_id"
  | "invalid_evidence_id"
  | "invalid_blueprint_id"
  | "invalid_blueprint";

/**
 * Raised when an input cannot become a valid Capture domain value. Messages
 * never include the rejected input.
 */
export class CaptureValidationError extends Error {
  readonly code: CaptureValidationErrorCode;

  constructor(code: CaptureValidationErrorCode, message: string) {
    super(message);
    this.name = "CaptureValidationError";
    this.code = code;
  }
}
