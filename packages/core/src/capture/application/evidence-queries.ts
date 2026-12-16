import {
  type ProjectId,
  ProjectNotFoundError,
  type ProjectStore,
} from "../../workspace/index.js";
import type { Blueprint } from "../domain/blueprint.js";
import type { BlueprintId } from "../domain/blueprint-id.js";
import type { EvidenceId } from "../domain/evidence-id.js";
import {
  type Evidence,
  parseViewport,
  type Snapshot,
} from "../domain/snapshot.js";
import type { SnapshotId } from "../domain/snapshot-id.js";
import type { ArtifactStore } from "./artifact-store.js";
import {
  BlueprintNotFoundError,
  EvidenceNotFoundError,
  SnapshotNotFoundError,
  UnsupportedViewportError,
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

/**
 * Deletes a snapshot with its evidence records and blueprint, then releases
 * the content no other evidence refers to. `SnapshotNotFoundError` when
 * there is none. Jobs whose result names the snapshot keep their record.
 * Deleting is the person's act: callers must have their authority.
 */
export async function deleteSnapshot(
  ports: {
    readonly snapshotStore: SnapshotStore;
    readonly artifactStore: ArtifactStore;
  },
  id: SnapshotId,
): Promise<void> {
  const digests = ports.snapshotStore.deleteSnapshot(id);

  if (digests === undefined) {
    throw new SnapshotNotFoundError();
  }

  const referenced = ports.snapshotStore.referencedDigests(digests);
  await ports.artifactStore.release(digests, (sha256) =>
    referenced.has(sha256),
  );
}

/** A blueprint; `BlueprintNotFoundError` when there is none. */
export function getBlueprint(
  ports: { readonly snapshotStore: SnapshotStore },
  id: BlueprintId,
): Blueprint {
  const blueprint = ports.snapshotStore.findBlueprint(id);

  if (blueprint === undefined) {
    throw new BlueprintNotFoundError();
  }

  return blueprint;
}

/**
 * The blueprint of a project: that of `snapshotId`, which must be one of the
 * project's snapshots (`SnapshotNotFoundError` otherwise), or else that of
 * the project's newest snapshot of the whole page that has one (a
 * section's is read by its snapshot); with `viewport`, a name or a
 * size (see `parseViewport`), only a blueprint taken at that viewport.
 * `UnsupportedViewportError` for another viewport, `BlueprintNotFoundError`
 * when there is none.
 */
export function getProjectBlueprint(
  ports: {
    readonly projectStore: ProjectStore;
    readonly snapshotStore: SnapshotStore;
  },
  projectId: ProjectId,
  snapshotId?: SnapshotId,
  viewport?: string,
): Blueprint {
  const size = viewport === undefined ? undefined : parseViewport(viewport);
  if (viewport !== undefined && size === undefined) {
    throw new UnsupportedViewportError();
  }
  if (ports.projectStore.findById(projectId) === undefined) {
    throw new ProjectNotFoundError(projectId);
  }

  let blueprint: Blueprint | undefined;
  if (snapshotId === undefined) {
    blueprint = ports.snapshotStore.findLatestBlueprint(projectId, size);
  } else {
    const snapshot = ports.snapshotStore.findSnapshot(snapshotId);
    if (!snapshot?.projectId.equals(projectId)) {
      throw new SnapshotNotFoundError();
    }
    blueprint = ports.snapshotStore.findBlueprintOfSnapshot(snapshotId);
    // A snapshot taken at another viewport has no blueprint at this one.
    if (
      size !== undefined &&
      blueprint !== undefined &&
      (blueprint.target.viewport.width !== size.width ||
        blueprint.target.viewport.height !== size.height)
    ) {
      blueprint = undefined;
    }
  }

  if (blueprint === undefined) {
    throw new BlueprintNotFoundError();
  }

  return blueprint;
}
