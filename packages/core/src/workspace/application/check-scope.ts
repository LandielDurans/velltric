import { classifyHost } from "../domain/destination-class.js";
import type { ProjectId } from "../domain/project-id.js";
import { maximumReferenceUrlLength } from "../domain/reference-url.js";
import { ScopeOrigin } from "../domain/scope-origin.js";
import { assessDestination } from "./assess-destination.js";
import type { HostResolver } from "./host-resolver.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import type { ScopeGrantStore } from "./scope-grant-store.js";
import type { UrlParser } from "./url-parser.js";

/** Why a URL is or is not within the authorized scope. */
export type ScopeDecisionReason =
  | "granted"
  | "invalid_url"
  | "trailing_dot_host"
  | "always_denied_destination"
  | "no_matching_grant"
  | "private_destination_not_granted"
  | "unresolvable_host";

export type ScopeDecision =
  | {
      readonly allowed: true;
      readonly reason: "granted";
      /** The addresses checked; navigation must connect only to these. */
      readonly addresses: readonly string[];
    }
  | {
      readonly allowed: false;
      readonly reason: Exclude<ScopeDecisionReason, "granted">;
    };

export interface CheckScopePorts {
  readonly projectStore: ProjectStore;
  readonly scopeGrantStore: ScopeGrantStore;
  readonly urlParser: UrlParser;
  readonly hostResolver: HostResolver;
}

/**
 * Decides whether navigating to `url` is within the authorized scope of the
 * project. Everything is denied unless all rules pass:
 *
 * 1. The URL is an absolute http or https URL with a host and no credentials.
 *    Its query string and fragment are ignored.
 * 2. Its host does not end with a dot.
 * 3. Its host is not an always-denied literal.
 * 4. A grant of the project has the same origin and a prefix covering the path.
 * 5. Where the host leads is allowed: a private destination only when a
 *    covering grant allows private networks, a name only when every address it resolves
 *    to is allowed. Names are resolved only after a grant matches.
 *
 * Navigation must call this before every navigation and every redirect hop,
 * and connect only to the returned addresses.
 */
export async function checkScope(
  ports: CheckScopePorts,
  input: { readonly projectId: ProjectId; readonly url: string },
): Promise<ScopeDecision> {
  if (ports.projectStore.findById(input.projectId) === undefined) {
    throw new ProjectNotFoundError(input.projectId);
  }

  const parts =
    input.url.length > maximumReferenceUrlLength
      ? undefined
      : ports.urlParser.parse(input.url);
  const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);

  if (parts === undefined || origin === undefined) {
    return { allowed: false, reason: "invalid_url" };
  }

  if (origin.host.endsWith(".")) {
    return { allowed: false, reason: "trailing_dot_host" };
  }

  // Refuse always-denied literals before looking at grants.
  if (classifyHost(origin.host) === "always_denied") {
    return { allowed: false, reason: "always_denied_destination" };
  }

  const covering = ports.scopeGrantStore
    .listGrants(input.projectId)
    .filter((candidate) => candidate.covers(origin, parts.path));

  if (covering.length === 0) {
    return { allowed: false, reason: "no_matching_grant" };
  }

  // The URL is allowed when any covering grant allows its destination, so the
  // decision never depends on the order of the grants.
  const destination = await assessDestination(
    origin.host,
    covering.some((grant) => grant.allowPrivateNetwork),
    ports.hostResolver,
  );

  if (!destination.allowed) {
    return {
      allowed: false,
      reason:
        destination.reason === "private_destination"
          ? "private_destination_not_granted"
          : destination.reason,
    };
  }

  return { allowed: true, reason: "granted", addresses: destination.addresses };
}
