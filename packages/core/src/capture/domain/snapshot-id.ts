import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";

/** Identity of a snapshot, with the same rules as `ProjectId`. */
export class SnapshotId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): SnapshotId {
    if (!isCanonicalUuidV7(value)) {
      throw new CaptureValidationError(
        "invalid_snapshot_id",
        "A snapshot identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new SnapshotId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: SnapshotId): boolean {
    return this.#value === other.#value;
  }
}
