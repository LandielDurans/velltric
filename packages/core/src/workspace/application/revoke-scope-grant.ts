import type { ProjectId } from "../domain/project-id.js";
import type { ScopeGrantId } from "../domain/scope-grant-id.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import { ScopeGrantNotFoundError } from "./scope-errors.js";
import type { ScopeGrantStore } from "./scope-grant-store.js";

/**
 * Revokes a grant of a project. It affects every later scope decision. A
 * missing project fails with `ProjectNotFoundError`; a grant that does not
 * exist in that project fails with `ScopeGrantNotFoundError`.
 *
 * Only a human may call this (see `grantScope`).
 */
export function revokeScopeGrant(
  ports: {
    readonly projectStore: ProjectStore;
    readonly scopeGrantStore: ScopeGrantStore;
  },
  input: { readonly projectId: ProjectId; readonly grantId: ScopeGrantId },
): void {
  if (ports.projectStore.findById(input.projectId) === undefined) {
    throw new ProjectNotFoundError(input.projectId);
  }

  if (!ports.scopeGrantStore.removeGrant(input.projectId, input.grantId)) {
    throw new ScopeGrantNotFoundError(input.grantId);
  }
}
