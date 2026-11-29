import { isCanonicalUuidV7 } from "./canonical-uuid-v7.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

/** Identity of a scope grant, with the same rules as `ProjectId`. */
export class ScopeGrantId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): ScopeGrantId {
    if (!isCanonicalUuidV7(value)) {
      throw new WorkspaceValidationError(
        "invalid_scope_grant_id",
        "A scope grant identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new ScopeGrantId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: ScopeGrantId): boolean {
    return this.#value === other.#value;
  }
}
