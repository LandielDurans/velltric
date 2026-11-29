import { isCanonicalUuidV7 } from "../../workspace/index.js";
import { CaptureValidationError } from "./capture-validation-error.js";

/** Identity of a browser session, with the same rules as `ProjectId`. */
export class SessionId {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static from(value: string): SessionId {
    if (!isCanonicalUuidV7(value)) {
      throw new CaptureValidationError(
        "invalid_session_id",
        "A session identifier must be a UUID version 7 in canonical lowercase form.",
      );
    }

    return new SessionId(value);
  }

  get value(): string {
    return this.#value;
  }

  equals(other: SessionId): boolean {
    return this.#value === other.#value;
  }
}
