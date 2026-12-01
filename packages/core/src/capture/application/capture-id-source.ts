import type { BlueprintId } from "../domain/blueprint-id.js";
import type { EvidenceId } from "../domain/evidence-id.js";
import type { SnapshotId } from "../domain/snapshot-id.js";

/**
 * Supplies new snapshot, evidence and blueprint identifiers; never the same
 * one twice.
 */
export interface CaptureIdSource {
  nextSnapshotId(): SnapshotId;
  nextEvidenceId(): EvidenceId;
  nextBlueprintId(): BlueprintId;
}
