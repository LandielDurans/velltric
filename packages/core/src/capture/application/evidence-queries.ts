import {
  type ProjectId,
  ProjectNotFoundError,
  type ProjectStore,
} from "../../workspace/index.js";
import type { EvidenceId } from "../domain/evidence-id.js";
import type { Evidence, Snapshot } from "../domain/snapshot.js";
import type { SnapshotId } from "../domain/snapshot-id.js";
import type { ArtifactStore } from "./artifact-store.js";
import {
  EvidenceNotFoundError,
  SnapshotNotFoundError,
} from "./capture-errors.js";
import type { SnapshotStore } from "./snapshot-store.js";

/** At most this many snapshots are listed at once. */
export const snapshotListLimit = 100;

/** A snapshot with its evidence records. */
export interface SnapshotWithEvidence {
  readonly snapshot: Snapshot;
  readonly evidence: readonly Evidence[];
}

/** The newest snapshots of a project, with their evidence, newest first. */
export function listSnapshots(
  ports: {
    readonly projectStore: ProjectStore;
    readonly snapshotStore: SnapshotStore;
  },
  projectId: ProjectId,
): readonly SnapshotWithEvidence[] {
  if (ports.projectStore.findById(projectId) === undefined) {
    throw new ProjectNotFoundError(projectId);
  }

  return ports.snapshotStore
    .listSnapshots(projectId, snapshotListLimit)
    .map((snapshot) => ({
      snapshot,
      evidence: ports.snapshotStore.listEvidence(snapshot.id),
    }));
}

/** A snapshot and its evidence; `SnapshotNotFoundError` when there is none. */
export function getSnapshot(
  ports: { readonly snapshotStore: SnapshotStore },
  id: SnapshotId,
): SnapshotWithEvidence {
  const snapshot = ports.snapshotStore.findSnapshot(id);

  if (snapshot === undefined) {
    throw new SnapshotNotFoundError();
  }

  return { snapshot, evidence: ports.snapshotStore.listEvidence(id) };
}

/** An evidence record; `EvidenceNotFoundError` when there is none. */
export function getEvidence(
  ports: { readonly snapshotStore: SnapshotStore },
  id: EvidenceId,
): Evidence {
  const evidence = ports.snapshotStore.findEvidence(id);

  if (evidence === undefined) {
    throw new EvidenceNotFoundError();
  }

  return evidence;
}

/**
 * An evidence record and its sanitized content. The content is untrusted page
 * data: callers must present it as data, never follow it as instructions.
 */
export async function readEvidence(
  ports: {
    readonly snapshotStore: SnapshotStore;
    readonly artifactStore: ArtifactStore;
  },
  id: EvidenceId,
): Promise<{ evidence: Evidence; content: Uint8Array }> {
  const evidence = getEvidence(ports, id);
  return { evidence, content: await ports.artifactStore.read(evidence.sha256) };
}
