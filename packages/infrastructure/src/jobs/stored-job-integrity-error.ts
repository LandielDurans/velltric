/**
 * Raised when a stored job row is not a valid job. Its message never
 * includes the stored values; the domain failure, when there is one, is
 * kept as `cause`.
 */
export class StoredJobIntegrityError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("A stored job record is not valid.", options);
    this.name = "StoredJobIntegrityError";
  }
}
