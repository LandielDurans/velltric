import type { ReferenceId } from "../domain/reference-id.js";

/**
 * Supplies the identifier of each new reference. Same contract as
 * `ProjectIdSource`: every call returns a new identifier, never a repeated one.
 */
export interface ReferenceIdSource {
  nextReferenceId(): ReferenceId;
}
