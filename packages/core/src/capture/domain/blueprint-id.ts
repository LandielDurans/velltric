import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";

/** Identity of a blueprint, with the same rules as `ProjectId`. */
export class BlueprintId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): BlueprintId {
    if (!isCanonicalUuidV7(value)) {
      throw new CaptureValidationError(
        "invalid_blueprint_id",
        "A blueprint identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new BlueprintId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: BlueprintId): boolean {
    return this.#value === other.#value;
  }
}
