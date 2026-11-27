import { Project } from "../domain/project.js";
import { ProjectName } from "../domain/project-name.js";
import type { ProjectIdSource } from "./project-id-source.js";
import type { ProjectStore } from "./project-store.js";

/**
 * Creates a project from a display name.
 *
 * The name is validated first, so an invalid name fails with
 * `WorkspaceValidationError` and has no effect. The identifier then comes from
 * the identifier source, and the project is stored and returned.
 *
 * When the store already holds that identifier, its `DuplicateProjectIdError`
 * propagates unchanged: nothing is overwritten and no other identifier is
 * tried.
 *
 * No authorization is performed. This use case must not be exposed through a
 * transport until authorization exists.
 */
export function createProject(
  projectIdSource: ProjectIdSource,
  projectStore: ProjectStore,
  name: string,
): Project {
  const projectName = ProjectName.from(name);
  const project = Project.create({
    id: projectIdSource.nextProjectId(),
    name: projectName,
  });

  projectStore.add(project);

  return project;
}
