import type { ProjectId } from "../../workspace/index.js";
import type { Blueprint } from "../domain/blueprint.js";
import type { BlueprintId } from "../domain/blueprint-id.js";
import type { EvidenceId } from "../domain/evidence-id.js";
import type { Evidence, Snapshot, Viewport } from "../domain/snapshot.js";
import type { SnapshotId } from "../domain/snapshot-id.js";

/**
 * Holds snapshots, their evidence records and their blueprints.
 *
 * Contract:
 *
 * - `addSnapshot` stores a snapshot, its evidence and its blueprint, if any,
 *   together, or nothing. The snapshot's project must exist, and every
 *   evidence record and the blueprint must belong to the snapshot and its
 *   project. A snapshot has at most one blueprint.
 * - `listSnapshots` returns at most `limit` snapshots of the project, newest
 *   first, and nothing from another project.
 * - `findSnapshot`, `listEvidence`, `findEvidence` and the blueprint lookups
 *   return `undefined` or an empty list when nothing matches.
 * - `findLatestBlueprint` returns the blueprint of the project's newest
 *   snapshot of the whole page that has one: a section's snapshot is never
 *   taken for the page's.
 * - A stored blueprint that is not valid is reported with an error, never
 *   returned or skipped.
 */
export interface SnapshotStore {
  addSnapshot(
    snapshot: Snapshot,
    evidence: readonly Evidence[],
    blueprint?: Blueprint,
  ): void;
  listSnapshots(projectId: ProjectId, limit: number): readonly Snapshot[];
  findSnapshot(id: SnapshotId): Snapshot | undefined;
  listEvidence(snapshotId: SnapshotId): readonly Evidence[];
  findEvidence(id: EvidenceId): Evidence | undefined;
  findBlueprint(id: BlueprintId): Blueprint | undefined;
  findBlueprintOfSnapshot(snapshotId: SnapshotId): Blueprint | undefined;
  /**
   * The blueprint of the project's newest snapshot of the whole page that
   * has one, taken at `viewport` when it is given.
   */
  findLatestBlueprint(
    projectId: ProjectId,
    viewport?: Viewport,
  ): Blueprint | undefined;
  /**
   * Deletes a snapshot with its evidence records and blueprint, together or
   * not at all, and returns the digests its evidence referred to; `undefined`
   * when there is no such snapshot.
   */
  deleteSnapshot(id: SnapshotId): readonly string[] | undefined;
  /**
   * The digests that evidence records refer to: all of them, or those among
   * `among`. One read, whatever the number of digests.
   */
  referencedDigests(among?: readonly string[]): ReadonlySet<string>;
  /** How many snapshots are stored, in every project. */
  countSnapshots(): number;
}
