import type { ProjectId } from "../domain/project-id.js";
import type { ReferenceId } from "../domain/reference-id.js";

/**
 * Raised by `ReferenceStore.addReference` when the project already has a
 * primary reference. It is not a validation error. The message never includes
 * the identifier, which is available as `projectId`.
 */
export class PrimaryReferenceExistsError extends Error {
  readonly projectId: ProjectId;

  constructor(projectId: ProjectId) {
    super("The project already has a primary reference.");
    this.name = "PrimaryReferenceExistsError";
    this.projectId = projectId;
  }
}

/**
 * Raised by `ReferenceStore.addReference` when a reference with the same
 * identifier is already stored. It is not a validation error.
 */
export class DuplicateReferenceIdError extends Error {
  readonly referenceId: ReferenceId;

  constructor(referenceId: ReferenceId) {
    super("A reference with this identifier already exists.");
    this.name = "DuplicateReferenceIdError";
    this.referenceId = referenceId;
  }
}
