import { randomUUIDv7 } from "node:crypto";

import { SessionId, type SessionIdSource } from "@velltric/core";

/**
 * Supplies session identifiers generated with `randomUUIDv7()` from
 * `node:crypto`. Each value goes through `SessionId.from`.
 */
export class RandomUuidV7SessionIdSource implements SessionIdSource {
  nextSessionId(): SessionId {
    return SessionId.from(randomUUIDv7());
  }
}
