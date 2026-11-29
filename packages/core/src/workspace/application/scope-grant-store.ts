import type { ProjectId } from "../domain/project-id.js";
import type { ScopeGrant } from "../domain/scope-grant.js";
import type { ScopeGrantId } from "../domain/scope-grant-id.js";

/**
 * Holds the scope grants of the Workspace module.
 *
 * Contract:
 *
 * - The store accepts grants only for stored projects.
 * - `addGrant` throws `ScopeGrantExistsError` when the project already has a
 *   grant with the same origin and path prefix, and changes nothing. The check
 *   and the insertion form one step.
 * - `listGrants` returns every grant of the project once, in an unspecified
 *   order, and nothing from another project.
 * - `removeGrant` removes the grant only when it belongs to the project, and
 *   reports whether it removed one.
 */
export interface ScopeGrantStore {
  addGrant(grant: ScopeGrant): void;
  listGrants(projectId: ProjectId): readonly ScopeGrant[];
  removeGrant(projectId: ProjectId, grantId: ScopeGrantId): boolean;
}
