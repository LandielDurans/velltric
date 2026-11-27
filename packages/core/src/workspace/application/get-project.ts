import type { Project } from "../domain/project.js";
import type { ProjectId } from "../domain/project-id.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";

/**
 * Returns the project with the given identifier, or fails with
 * `ProjectNotFoundError` when it does not exist. It never returns another
 * project or a default value.
 *
 * No authorization is performed. This use case must not be exposed through a
 * transport until authorization exists.
 */
export function getProject(projectStore: ProjectStore, id: ProjectId): Project {
  const project = projectStore.findById(id);

  if (project === undefined) {
    throw new ProjectNotFoundError(id);
  }

  return project;
}
