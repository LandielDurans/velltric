import type { ProjectId } from "../domain/project-id.js";

/**
 * Raised by `ProjectStore.add` when a project with the same identifier is
 * already stored. It is not a validation error.
 *
 * The message never includes the identifier, which is available as
 * `projectId`.
 */
export class DuplicateProjectIdError extends Error {
  readonly projectId: ProjectId;

  constructor(projectId: ProjectId) {
    super("A project with this identifier already exists.");
    this.name = "DuplicateProjectIdError";
    this.projectId = projectId;
  }
}
