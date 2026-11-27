import { WorkspaceValidationError } from "./workspace-validation-error.js";

/**
 * Human-readable display name of a project.
 *
 * A display name is a mutable label, never an identity: projects may share a
 * name, and a project keeps its identity when renamed.
 *
 * Provisional: surrounding whitespace is trimmed and blank names are
 * rejected. No length, character-set or uniqueness rule is established.
 */
export class ProjectName {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): ProjectName {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      throw new WorkspaceValidationError(
        "invalid_project_name",
        "A project name must not be blank.",
      );
    }

    return new ProjectName(trimmed);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: ProjectName): boolean {
    return this.#value === other.#value;
  }
}
