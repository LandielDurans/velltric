import type { ProjectId } from "../domain/project-id.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";

/** The project has an open session or a job that has not finished. */
export class ProjectInUseError extends Error {
  constructor() {
    super(
      "The project has an open session or a job that has not finished; close its sessions, or wait for its jobs, first.",
    );
    this.name = "ProjectInUseError";
  }
}

/** Whether the modules that act on a project are acting on it now. */
export interface ProjectActivity {
  isInUse(projectId: ProjectId): boolean;
}

/**
 * Deletes everything stored for a project, together or not at all.
 *
 * Contract:
 *
 * - `eraseProject` deletes the project and everything every module stored
 *   for it in one transaction, and returns the digests of the content its
 *   evidence referred to; `undefined` when there is no such project.
 */
export interface ProjectEraser {
  eraseProject(projectId: ProjectId): readonly string[] | undefined;
}

/** Releases stored content no record refers to any more. Never fails. */
export interface StorageReclaimer {
  release(sha256s: readonly string[]): Promise<void>;
}

/**
 * Deletes a project with its references, scope grants, snapshots, evidence,
 * blueprints and jobs, then releases the content nothing else refers to.
 * `ProjectNotFoundError` when there is none; `ProjectInUseError`, deleting
 * nothing, while it has an open session or an unfinished job. Deleting is
 * the person's act: callers must have their authority.
 */
export async function deleteProject(
  ports: {
    readonly projectStore: ProjectStore;
    readonly projectActivity: ProjectActivity;
    readonly projectEraser: ProjectEraser;
    readonly storageReclaimer: StorageReclaimer;
  },
  projectId: ProjectId,
): Promise<void> {
  if (ports.projectStore.findById(projectId) === undefined) {
    throw new ProjectNotFoundError(projectId);
  }
  if (ports.projectActivity.isInUse(projectId)) {
    throw new ProjectInUseError();
  }

  const digests = ports.projectEraser.eraseProject(projectId);
  if (digests === undefined) {
    throw new ProjectNotFoundError(projectId);
  }

  await ports.storageReclaimer.release(digests);
}
