import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";

/** Identity of an evidence record, with the same rules as `ProjectId`. */
export class EvidenceId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): EvidenceId {
    if (!isCanonicalUuidV7(value)) {
      throw new CaptureValidationError(
        "invalid_evidence_id",
        "A evidence identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new EvidenceId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: EvidenceId): boolean {
    return this.#value === other.#value;
  }
}
