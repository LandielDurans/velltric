import type { Project } from "../domain/project.js";
import type { ProjectStore } from "./project-store.js";

/**
 * Returns the stored projects as `ProjectStore.list` supplies them: every
 * project once, in no specified order and without pagination.
 *
 * No authorization is performed. This use case must not be exposed through a
 * transport until authorization exists.
 */
export function listProjects(projectStore: ProjectStore): readonly Project[] {
  return projectStore.list();
}
