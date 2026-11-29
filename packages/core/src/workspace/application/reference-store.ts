import type { ProjectId } from "../domain/project-id.js";
import type { Reference } from "../domain/reference.js";

/**
 * Holds the references of the Workspace module.
 *
 * Contract:
 *
 * - References are told apart by identifier. A reference is returned with the
 *   identifier, project, role and URL it was added with.
 * - No method of this port replaces or removes a stored reference.
 * - The store accepts references only for stored projects; callers check that
 *   the project exists first.
 */
export interface ReferenceStore {
  /**
   * Stores the reference.
   *
   * - When a reference with the same identifier is already stored, throws
   *   `DuplicateReferenceIdError` and changes nothing.
   * - When the reference is primary and its project already has a primary
   *   reference, throws `PrimaryReferenceExistsError` and changes nothing.
   *   This check and the insertion form one step.
   */
  addReference(reference: Reference): void;

  /**
   * Returns every reference of the project exactly once, in an unspecified
   * order, and nothing from any other project. Never changes the store.
   */
  listReferences(projectId: ProjectId): readonly Reference[];
}
