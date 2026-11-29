import { isCanonicalUuidV7 } from "./canonical-uuid-v7.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

/**
 * Logical identity of a project: a UUID version 7 (RFC 9562).
 *
 * Only the canonical lowercase textual form is accepted. Any other value is
 * rejected, including uppercase forms and other UUID versions. Values are not
 * normalized: an accepted value is kept and compared exactly as given.
 *
 * The identity is assigned once and never derived from mutable attributes
 * such as display names or URLs. The core never generates identifiers: it
 * obtains them through a port. Once accepted, the value is opaque: no
 * timestamp and no ordering is read from it.
 */
export class ProjectId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): ProjectId {
    if (!isCanonicalUuidV7(value)) {
      throw new WorkspaceValidationError(
        "invalid_project_id",
        "A project identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new ProjectId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: ProjectId): boolean {
    return this.#value === other.#value;
  }
}
