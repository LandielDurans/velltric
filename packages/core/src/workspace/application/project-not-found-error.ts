import type { ProjectId } from "../domain/project-id.js";

/**
 * Raised by `getProject` when no project has the requested identifier. It is
 * not a validation error.
 *
 * The message never includes the identifier, which is available as
 * `projectId`.
 */
export class ProjectNotFoundError extends Error {
  readonly projectId: ProjectId;

  constructor(projectId: ProjectId) {
    super("No project exists with the requested identifier.");
    this.name = "ProjectNotFoundError";
    this.projectId = projectId;
  }
}
