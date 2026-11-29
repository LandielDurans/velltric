import type { ProjectId } from "../domain/project-id.js";
import type { ScopeGrantId } from "../domain/scope-grant-id.js";

/** The project already has a grant with the same origin and path prefix. */
export class ScopeGrantExistsError extends Error {
  readonly projectId: ProjectId;

  constructor(projectId: ProjectId) {
    super("The project already has a grant for this origin and path prefix.");
    this.name = "ScopeGrantExistsError";
    this.projectId = projectId;
  }
}

/** No grant with this identifier exists in the project. */
export class ScopeGrantNotFoundError extends Error {
  readonly grantId: ScopeGrantId;

  constructor(grantId: ScopeGrantId) {
    super("The scope grant does not exist.");
    this.name = "ScopeGrantNotFoundError";
    this.grantId = grantId;
  }
}

/** Why a grant was refused by the destination policy. */
export type ScopeGrantRefusal =
  | "always_denied_destination"
  | "private_network_not_allowed"
  | "unresolvable_host";

const messages: Readonly<Record<ScopeGrantRefusal, string>> = {
  always_denied_destination:
    "The origin leads to a destination that is never allowed, such as a link-local, metadata, multicast or unspecified address.",
  private_network_not_allowed:
    "The origin leads to a private network or loopback destination; grant it with allowPrivateNetwork to allow it.",
  unresolvable_host: "The host of the origin could not be resolved.",
};

/**
 * The destination policy refused a grant. It is not a validation error. The
 * message never includes the origin.
 */
export class ScopeGrantRefusedError extends Error {
  readonly reason: ScopeGrantRefusal;

  constructor(reason: ScopeGrantRefusal) {
    super(messages[reason]);
    this.name = "ScopeGrantRefusedError";
    this.reason = reason;
  }
}
