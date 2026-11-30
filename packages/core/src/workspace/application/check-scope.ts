import { classifyHost } from "../domain/destination-class.js";
import type { ProjectId } from "../domain/project-id.js";
import { maximumReferenceUrlLength } from "../domain/reference-url.js";
import type { ScopeGrant } from "../domain/scope-grant.js";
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

/** Why a URL matches no grant, before any resolution. */
export type ScopeMismatchReason =
  | "invalid_url"
  | "trailing_dot_host"
  | "always_denied_destination"
  | "no_matching_grant";

/** The grants that cover a URL, or why none does. */
export type ScopeMatch =
  | { readonly matched: true; readonly grants: readonly ScopeGrant[] }
  | { readonly matched: false; readonly reason: ScopeMismatchReason };

export interface MatchScopePorts {
  readonly scopeGrantStore: ScopeGrantStore;
  readonly urlParser: UrlParser;
}

export interface CheckScopePorts extends MatchScopePorts {
  readonly projectStore: ProjectStore;
  readonly hostResolver: HostResolver;
}

/**
 * The grants of the project that cover `url`, without resolving anything.
 * Rules 1 to 4 of `checkScope` apply. With `originOnly`, any grant of the
 * URL's origin covers it, whatever its path prefix; the path is ignored.
 *
 * It does not check that the project exists: a missing project has no grants.
 */
export function matchScope(
  ports: MatchScopePorts,
  input: {
    readonly projectId: ProjectId;
    readonly url: string;
    readonly originOnly?: boolean;
  },
): ScopeMatch {
  const parts =
    input.url.length > maximumReferenceUrlLength
      ? undefined
      : ports.urlParser.parse(input.url);
  const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);

  if (parts === undefined || origin === undefined) {
    return { matched: false, reason: "invalid_url" };
  }

  if (origin.host.endsWith(".")) {
    return { matched: false, reason: "trailing_dot_host" };
  }

  // Refuse always-denied literals before looking at grants.
  if (classifyHost(origin.host) === "always_denied") {
    return { matched: false, reason: "always_denied_destination" };
  }

  const grants = ports.scopeGrantStore
    .listGrants(input.projectId)
    .filter((grant) =>
      input.originOnly === true
        ? grant.origin.equals(origin)
        : grant.covers(origin, parts.path),
    );

  return grants.length === 0
    ? { matched: false, reason: "no_matching_grant" }
    : { matched: true, grants };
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
 *    covering grant allows private networks, a name only when every address
 *    it resolves to is allowed. Names are resolved only after a grant matches.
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

  return decide(ports, input.url, matchScope(ports, input));
}

/**
 * Decides whether a connection to `host` and `port` may be opened, as a
 * network guard sees it for a tunnel (`CONNECT`), where neither the scheme
 * nor the path is known. It is allowed when a grant of an `https` or `http`
 * origin with that host and port allows its destination; path prefixes are
 * not considered. `host` is written as in a URL: IPv6 literals in brackets.
 */
export async function checkScopeConnection(
  ports: CheckScopePorts,
  input: {
    readonly projectId: ProjectId;
    readonly host: string;
    readonly port: number;
  },
): Promise<ScopeDecision> {
  if (ports.projectStore.findById(input.projectId) === undefined) {
    throw new ProjectNotFoundError(input.projectId);
  }

  if (
    !Number.isInteger(input.port) ||
    input.port < 1 ||
    input.port > 65535 ||
    !/^(?:\[[0-9A-Fa-f:.%]+\]|[^\s/?#@[\]:\\]+)$/.test(input.host)
  ) {
    return { allowed: false, reason: "invalid_url" };
  }

  let firstMismatch: ScopeMatch | undefined;

  for (const scheme of ["https", "http"]) {
    const url = `${scheme}://${input.host}:${String(input.port)}/`;
    const match = matchScope(ports, {
      projectId: input.projectId,
      url,
      originOnly: true,
    });

    if (match.matched) {
      return decide(ports, url, match);
    }

    firstMismatch ??= match;
  }

  return decide(ports, "", firstMismatch ?? noMatch);
}

const noMatch: ScopeMatch = { matched: false, reason: "no_matching_grant" };

async function decide(
  ports: CheckScopePorts,
  url: string,
  match: ScopeMatch,
): Promise<ScopeDecision> {
  if (!match.matched) {
    return { allowed: false, reason: match.reason };
  }

  const parts = ports.urlParser.parse(url);
  const origin = parts === undefined ? undefined : ScopeOrigin.ofUrl(parts);

  if (origin === undefined) {
    return { allowed: false, reason: "invalid_url" };
  }

  // The URL is allowed when any covering grant allows its destination, so the
  // decision never depends on the order of the grants.
  const destination = await assessDestination(
    origin.host,
    match.grants.some((grant) => grant.allowPrivateNetwork),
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
