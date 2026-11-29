import { randomUUIDv7 } from "node:crypto";

import { ReferenceId, type ReferenceIdSource } from "@velltric/core";

/**
 * Supplies reference identifiers generated with `randomUUIDv7()` from
 * `node:crypto`. Each value goes through `ReferenceId.from`.
 */
export class RandomUuidV7ReferenceIdSource implements ReferenceIdSource {
  nextReferenceId(): ReferenceId {
    return ReferenceId.from(randomUUIDv7());
  }
}
