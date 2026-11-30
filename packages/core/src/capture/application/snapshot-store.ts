import type { ProjectId } from "../../workspace/index.js";
import type { EvidenceId } from "../domain/evidence-id.js";
import type { Evidence, Snapshot } from "../domain/snapshot.js";
import type { SnapshotId } from "../domain/snapshot-id.js";

/**
 * Holds snapshots and their evidence records.
 *
 * Contract:
 *
 * - `addSnapshot` stores a snapshot and its evidence together, or nothing.
 *   The snapshot's project must exist, and every evidence record must belong
 *   to the snapshot and its project.
 * - `listSnapshots` returns at most `limit` snapshots of the project, newest
 *   first, and nothing from another project.
 * - `findSnapshot`, `listEvidence` and `findEvidence` return `undefined` or an
 *   empty list when nothing matches.
 */
export interface SnapshotStore {
  addSnapshot(snapshot: Snapshot, evidence: readonly Evidence[]): void;
  listSnapshots(projectId: ProjectId, limit: number): readonly Snapshot[];
  findSnapshot(id: SnapshotId): Snapshot | undefined;
  listEvidence(snapshotId: SnapshotId): readonly Evidence[];
  findEvidence(id: EvidenceId): Evidence | undefined;
}
