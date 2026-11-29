import type { ProjectId } from "../domain/project-id.js";
import type { Reference } from "../domain/reference.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import type { ReferenceStore } from "./reference-store.js";

/**
 * Returns the references of one project, in no specified order and without
 * pagination. A missing project fails with `ProjectNotFoundError`; references
 * of other projects are never returned.
 */
export function listReferences(
  ports: {
    readonly projectStore: ProjectStore;
    readonly referenceStore: ReferenceStore;
  },
  projectId: ProjectId,
): readonly Reference[] {
  if (ports.projectStore.findById(projectId) === undefined) {
    throw new ProjectNotFoundError(projectId);
  }

  return ports.referenceStore.listReferences(projectId);
}
