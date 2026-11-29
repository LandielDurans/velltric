import type { ProjectId } from "./project-id.js";
import type { ScopeGrantId } from "./scope-grant-id.js";
import type { ScopeOrigin } from "./scope-origin.js";
import type { ScopePathPrefix } from "./scope-path-prefix.js";

/**
 * Authorization, given by the user, to navigate within one exact origin and
 * path prefix of a project. Private destinations need `allowPrivateNetwork`;
 * always-denied destinations are never allowed. Instances are immutable.
 */
export class ScopeGrant {
  readonly #id: ScopeGrantId;
  readonly #projectId: ProjectId;
  readonly #origin: ScopeOrigin;
  readonly #pathPrefix: ScopePathPrefix;
  readonly #allowPrivateNetwork: boolean;

  private constructor(
    id: ScopeGrantId,
    projectId: ProjectId,
    origin: ScopeOrigin,
    pathPrefix: ScopePathPrefix,
    allowPrivateNetwork: boolean,
  ) {
    this.#id = id;
    this.#projectId = projectId;
    this.#origin = origin;
    this.#pathPrefix = pathPrefix;
    this.#allowPrivateNetwork = allowPrivateNetwork;
  }

  static create(input: {
    readonly id: ScopeGrantId;
    readonly projectId: ProjectId;
    readonly origin: ScopeOrigin;
    readonly pathPrefix: ScopePathPrefix;
    readonly allowPrivateNetwork: boolean;
  }): ScopeGrant {
    return new ScopeGrant(
      input.id,
      input.projectId,
      input.origin,
      input.pathPrefix,
      input.allowPrivateNetwork,
    );
  }

  get id(): ScopeGrantId {
    return this.#id;
  }

  get projectId(): ProjectId {
    return this.#projectId;
  }

  get origin(): ScopeOrigin {
    return this.#origin;
  }

  get pathPrefix(): ScopePathPrefix {
    return this.#pathPrefix;
  }

  get allowPrivateNetwork(): boolean {
    return this.#allowPrivateNetwork;
  }

  /** Whether this grant covers the origin and path. */
  covers(origin: ScopeOrigin, path: string): boolean {
    return this.#origin.equals(origin) && this.#pathPrefix.covers(path);
  }
}
