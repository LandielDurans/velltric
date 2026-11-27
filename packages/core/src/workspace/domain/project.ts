import type { ProjectId } from "./project-id.js";
import type { ProjectName } from "./project-name.js";

/**
 * A project: the isolated unit of work owned by the Workspace module.
 *
 * Instances are immutable. Two instances denote the same project when their
 * identities are equal, whatever their display names are.
 */
export class Project {
  readonly #id: ProjectId;
  readonly #name: ProjectName;

  private constructor(id: ProjectId, name: ProjectName) {
    this.#id = id;
    this.#name = name;
  }

  static create(input: {
    readonly id: ProjectId;
    readonly name: ProjectName;
  }): Project {
    return new Project(input.id, input.name);
  }

  get id(): ProjectId {
    return this.#id;
  }

  get name(): ProjectName {
    return this.#name;
  }

  /** Returns this project under a new display name, keeping its identity. */
  rename(name: ProjectName): Project {
    return new Project(this.#id, name);
  }

  /** Whether both instances denote the same project, compared by identity. */
  isSameProjectAs(other: Project): boolean {
    return this.#id.equals(other.#id);
  }
}
