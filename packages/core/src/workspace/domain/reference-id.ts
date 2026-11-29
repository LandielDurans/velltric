import { WorkspaceValidationError } from "./workspace-validation-error.js";

/** Same textual form as project identifiers: see `ProjectId`. */
const canonicalUuidV7Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Logical identity of a reference: a UUID version 7 (RFC 9562) in canonical
 * lowercase form, with the same rules as `ProjectId`. The core never
 * generates it; it is supplied through a port. It never depends on the URL.
 */
export class ReferenceId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): ReferenceId {
    if (!canonicalUuidV7Pattern.test(value)) {
      throw new WorkspaceValidationError(
        "invalid_reference_id",
        "A reference identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new ReferenceId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: ReferenceId): boolean {
    return this.#value === other.#value;
  }
}
