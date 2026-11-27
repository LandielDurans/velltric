import { WorkspaceValidationError } from "./workspace-validation-error.js";

/**
 * Logical identity of a project.
 *
 * The identity is assigned once, supplied from outside the domain, and never
 * derived from mutable attributes such as display names or URLs.
 *
 * Provisional: the identifier format is undecided (ADR-009 leaves the UUID
 * variant open). Until then the value is an opaque token that is stored and
 * compared exactly as given, and only blank values are rejected. Identifier
 * generation is intentionally not implemented here.
 */
export class ProjectId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): ProjectId {
    if (value.trim().length === 0) {
      throw new WorkspaceValidationError(
        "invalid_project_id",
        "A project identifier must not be blank.",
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
