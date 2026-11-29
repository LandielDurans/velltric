import type { ProjectId } from "../domain/project-id.js";
import { ScopeGrant } from "../domain/scope-grant.js";
import { ScopeOrigin } from "../domain/scope-origin.js";
import { ScopePathPrefix } from "../domain/scope-path-prefix.js";
import { assessDestination } from "./assess-destination.js";
import type { HostResolver } from "./host-resolver.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import { ScopeGrantRefusedError } from "./scope-errors.js";
import type { ScopeGrantIdSource } from "./scope-grant-id-source.js";
import type { ScopeGrantStore } from "./scope-grant-store.js";
import type { UrlParser } from "./url-parser.js";

export interface GrantScopePorts {
  readonly projectStore: ProjectStore;
  readonly scopeGrantStore: ScopeGrantStore;
  readonly scopeGrantIdSource: ScopeGrantIdSource;
  readonly urlParser: UrlParser;
  readonly hostResolver: HostResolver;
}

/**
 * Grants navigation scope over one exact origin and path prefix.
 *
 * Only a human may call this: the daemon requires its admin credential, and
 * the CLI asks for confirmation in an interactive terminal.
 *
 * The origin and prefix are validated first. A missing project fails with
 * `ProjectNotFoundError`. The destination policy then applies: an
 * always-denied destination, a private one without `allowPrivateNetwork`, or a
 * host that does not resolve fail with `ScopeGrantRefusedError`. An identical
 * grant fails with the store's `ScopeGrantExistsError`.
 */
export async function grantScope(
  ports: GrantScopePorts,
  input: {
    readonly projectId: ProjectId;
    readonly origin: string;
    readonly pathPrefix?: string;
    readonly allowPrivateNetwork: boolean;
  },
): Promise<ScopeGrant> {
  const origin = ScopeOrigin.from(
    input.origin,
    ports.urlParser.parse(input.origin),
  );
  const pathPrefix =
    input.pathPrefix === undefined
      ? ScopePathPrefix.root
      : ScopePathPrefix.from(input.pathPrefix);

  if (ports.projectStore.findById(input.projectId) === undefined) {
    throw new ProjectNotFoundError(input.projectId);
  }

  const assessment = await assessDestination(
    origin.host,
    input.allowPrivateNetwork,
    ports.hostResolver,
  );

  if (!assessment.allowed) {
    throw new ScopeGrantRefusedError(
      assessment.reason === "private_destination"
        ? "private_network_not_allowed"
        : assessment.reason,
    );
  }

  const grant = ScopeGrant.create({
    id: ports.scopeGrantIdSource.nextScopeGrantId(),
    projectId: input.projectId,
    origin,
    pathPrefix,
    allowPrivateNetwork: input.allowPrivateNetwork,
  });

  ports.scopeGrantStore.addGrant(grant);

  return grant;
}
