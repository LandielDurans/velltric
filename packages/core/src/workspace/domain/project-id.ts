import { WorkspaceValidationError } from "./workspace-validation-error.js";

/**
 * Textual form accepted for a project identifier: a UUID version 7 in the
 * 8-4-4-4-12 layout of RFC 9562, with the version digit `7` and the RFC 9562
 * variant, which makes the first digit of the fourth group `8`, `9`, `a` or
 * `b`.
 *
 * Accepting lowercase only is a project rule. RFC 9562 allows any letter case.
 */
const canonicalUuidV7Pattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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
    if (!canonicalUuidV7Pattern.test(value)) {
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
