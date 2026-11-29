import type { ProjectId } from "../domain/project-id.js";
import type { ScopeGrant } from "../domain/scope-grant.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import type { ScopeGrantStore } from "./scope-grant-store.js";

/** Returns the grants of one project, in no specified order. */
export function listScopeGrants(
  ports: {
    readonly projectStore: ProjectStore;
    readonly scopeGrantStore: ScopeGrantStore;
  },
  projectId: ProjectId,
): readonly ScopeGrant[] {
  if (ports.projectStore.findById(projectId) === undefined) {
    throw new ProjectNotFoundError(projectId);
  }

  return ports.scopeGrantStore.listGrants(projectId);
}
