import { randomUUIDv7 } from "node:crypto";

import { JobId, type JobIdSource } from "@velltric/core";

/**
 * Supplies job identifiers generated with `randomUUIDv7()` from
 * `node:crypto`, each checked by its domain value.
 */
export class RandomUuidV7JobIdSource implements JobIdSource {
  nextJobId(): JobId {
    return JobId.from(randomUUIDv7());
  }
}
