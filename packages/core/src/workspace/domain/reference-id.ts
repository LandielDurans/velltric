import { isCanonicalUuidV7 } from "./canonical-uuid-v7.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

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
    if (!isCanonicalUuidV7(value)) {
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
