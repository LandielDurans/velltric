import type { ProjectId } from "./project-id.js";
import type { ReferenceId } from "./reference-id.js";
import type { ReferenceRole } from "./reference-role.js";
import type { ReferenceUrl } from "./reference-url.js";

/**
 * An application observed for a project: the primary one, or a complementary
 * one. Registering a reference records what will be observed; it grants no
 * scope and contacts nothing.
 *
 * Instances are immutable. Two instances denote the same reference when their
 * identities are equal.
 */
export class Reference {
  readonly #id: ReferenceId;
  readonly #projectId: ProjectId;
  readonly #role: ReferenceRole;
  readonly #url: ReferenceUrl;

  private constructor(
    id: ReferenceId,
    projectId: ProjectId,
    role: ReferenceRole,
    url: ReferenceUrl,
  ) {
    this.#id = id;
    this.#projectId = projectId;
    this.#role = role;
    this.#url = url;
  }

  static create(input: {
    readonly id: ReferenceId;
    readonly projectId: ProjectId;
    readonly role: ReferenceRole;
    readonly url: ReferenceUrl;
  }): Reference {
    return new Reference(input.id, input.projectId, input.role, input.url);
  }

  get id(): ReferenceId {
    return this.#id;
  }

  get projectId(): ProjectId {
    return this.#projectId;
  }

  get role(): ReferenceRole {
    return this.#role;
  }

  get url(): ReferenceUrl {
    return this.#url;
  }

  isSameReferenceAs(other: Reference): boolean {
    return this.#id.equals(other.#id);
  }
}
