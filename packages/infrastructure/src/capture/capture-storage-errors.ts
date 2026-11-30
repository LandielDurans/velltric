/**
 * Raised when a stored snapshot or evidence row is not a valid domain value.
 * Its message never includes the stored values; the domain failure, when
 * there is one, is kept as `cause`.
 */
export class StoredSnapshotIntegrityError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("A stored snapshot or evidence record is not valid.", options);
    this.name = "StoredSnapshotIntegrityError";
  }
}

/**
 * Raised when stored evidence content is missing or no longer matches its
 * SHA-256. The message never includes the digest or a path.
 */
export class StoredEvidenceIntegrityError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super("Stored evidence content is missing or damaged.", options);
    this.name = "StoredEvidenceIntegrityError";
  }
}
