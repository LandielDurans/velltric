import type { EvidenceId } from "../domain/evidence-id.js";
import type { SnapshotId } from "../domain/snapshot-id.js";

/** Supplies new snapshot and evidence identifiers; never the same one twice. */
export interface CaptureIdSource {
  nextSnapshotId(): SnapshotId;
  nextEvidenceId(): EvidenceId;
}
