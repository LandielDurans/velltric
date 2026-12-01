import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { JobsValidationError } from "./jobs-validation-error.js";

/** Identity of a job, with the same rules as `ProjectId`. */
export class JobId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): JobId {
    if (!isCanonicalUuidV7(value)) {
      throw new JobsValidationError(
        "invalid_job_id",
        "A job identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new JobId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: JobId): boolean {
    return this.#value === other.#value;
  }
}
