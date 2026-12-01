import { randomUUIDv7 } from "node:crypto";

import {
  BlueprintId,
  type CaptureIdSource,
  EvidenceId,
  SnapshotId,
} from "@velltric/core";

/**
 * Supplies snapshot, evidence and blueprint identifiers generated with
 * `randomUUIDv7()` from `node:crypto`, each checked by its domain value.
 */
export class RandomUuidV7CaptureIdSource implements CaptureIdSource {
  nextSnapshotId(): SnapshotId {
    return SnapshotId.from(randomUUIDv7());
  }

  nextEvidenceId(): EvidenceId {
    return EvidenceId.from(randomUUIDv7());
  }

  nextBlueprintId(): BlueprintId {
    return BlueprintId.from(randomUUIDv7());
  }
}
