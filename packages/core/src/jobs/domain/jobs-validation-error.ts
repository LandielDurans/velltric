/** Reason a Jobs domain value was rejected. Internal, like the Workspace codes. */
export type JobsValidationErrorCode = "invalid_job_id";

/**
 * Raised when an input cannot become a valid Jobs domain value. Messages
 * never include the rejected input.
 */
export class JobsValidationError extends Error {
  readonly code: JobsValidationErrorCode;

  constructor(code: JobsValidationErrorCode, message: string) {
    super(message);
    this.name = "JobsValidationError";
    this.code = code;
  }
}
