import { randomUUIDv7 } from "node:crypto";

import { ScopeGrantId, type ScopeGrantIdSource } from "@velltric/core";

/**
 * Supplies scope grant identifiers generated with `randomUUIDv7()` from
 * `node:crypto`. Each value goes through `ScopeGrantId.from`.
 */
export class RandomUuidV7ScopeGrantIdSource implements ScopeGrantIdSource {
  nextScopeGrantId(): ScopeGrantId {
    return ScopeGrantId.from(randomUUIDv7());
  }
}
