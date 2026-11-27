import type { Project } from "../domain/project.js";
import type { ProjectId } from "../domain/project-id.js";

/**
 * Holds the projects of the Workspace module.
 *
 * Contract:
 *
 * - Projects are told apart by identifier, compared with `ProjectId.equals`.
 *   Display names play no part: projects that share a name are separate
 *   entries.
 * - No method of this port replaces or removes a stored project.
 * - A project is returned with the identifier and the display name it was
 *   added with. Returning the same instance is not required.
 * - `DuplicateProjectIdError` is reserved for the case described in `add`. How
 *   an implementation reports a failure of its own, such as unreadable
 *   storage, is not defined yet.
 *
 * Provisional: both project ports are synchronous. Their only implementations
 * are in-memory test doubles, so nothing has to wait and a failure has a
 * single channel, the thrown error. Revisit when the first persistence adapter
 * is designed: if an implementation has to wait, the ports and the use cases
 * become asynchronous in the same change.
 */
export interface ProjectStore {
  /**
   * Stores the project.
   *
   * - Afterwards, `findById(project.id)` returns the project and `list()`
   *   contains it exactly once.
   * - When a project with the same identifier is already stored, it throws
   *   `DuplicateProjectIdError` and leaves the store as it was. It never
   *   overwrites.
   */
  add(project: Project): void;

  /**
   * Returns the stored project with this identifier, or `undefined` when
   * there is none. It never returns another project and never changes the
   * store.
   */
  findById(id: ProjectId): Project | undefined;

  /**
   * Returns every stored project exactly once, or an empty array when nothing
   * is stored.
   *
   * - The order is unspecified and may differ between calls.
   * - There is no pagination: the result is complete.
   * - The result is a snapshot: later calls to `add` do not change it.
   * - It never changes the store.
   */
  list(): readonly Project[];
}
