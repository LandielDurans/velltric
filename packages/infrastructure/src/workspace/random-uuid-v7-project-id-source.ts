import { randomUUIDv7 } from "node:crypto";

import { ProjectId, type ProjectIdSource } from "@velltric/core";

/**
 * Supplies project identifiers generated with `randomUUIDv7()` from
 * `node:crypto`.
 *
 * Every value goes through `ProjectId.from`, so the core's rule stays the only
 * definition of a valid project identifier.
 */
export class RandomUuidV7ProjectIdSource implements ProjectIdSource {
  nextProjectId(): ProjectId {
    return ProjectId.from(randomUUIDv7());
  }
}
