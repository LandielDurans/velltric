import { describe, expect, it } from "vitest";

import type { Project } from "../domain/project.js";
import { ProjectId } from "../domain/project-id.js";
import { WorkspaceValidationError } from "../domain/workspace-validation-error.js";
import { createProject } from "./create-project.js";
import { deleteProject, ProjectInUseError } from "./delete-project.js";
import { DuplicateProjectIdError } from "./duplicate-project-id-error.js";
import { getProject } from "./get-project.js";
import { listProjects } from "./list-projects.js";
import type { ProjectIdSource } from "./project-id-source.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";

const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";
const thirdId = "01890000-0000-7000-8000-000000000003";

/**
 * Deterministic identifier source: supplies the given identifiers in order.
 * A test may script the same identifier twice to provoke a collision, which a
 * real source must never do.
 */
class ScriptedProjectIdSource implements ProjectIdSource {
  readonly #remaining: ProjectId[];

  constructor(...values: string[]) {
    this.#remaining = values.map((value) => ProjectId.from(value));
  }

  nextProjectId(): ProjectId {
    const next = this.#remaining.shift();

    if (next === undefined) {
      throw new Error("The scripted identifier source has no identifier left.");
    }

    return next;
  }
}

/**
 * In-memory project store. It lists projects in reverse insertion order, so a
 * test that relied on the order in which projects were added would fail.
 */
class InMemoryProjectStore implements ProjectStore {
  readonly #projects = new Map<string, Project>();

  add(project: Project): void {
    if (this.#projects.has(project.id.value)) {
      throw new DuplicateProjectIdError(project.id);
    }

    this.#projects.set(project.id.value, project);
  }

  findById(id: ProjectId): Project | undefined {
    return this.#projects.get(id.value);
  }

  list(): readonly Project[] {
    return [...this.#projects.values()].reverse();
  }
}

/** Order-independent view of a listing: one "identifier name" entry each. */
function describeProjects(projects: readonly Project[]): string[] {
  return projects
    .map((project) => `${project.id.value} ${project.name.value}`)
    .toSorted();
}

/** Runs the action and returns the error of the expected type it throws. */
function thrownBy<T extends Error>(
  errorType: abstract new (...args: never[]) => T,
  action: () => unknown,
): T {
  try {
    action();
  } catch (error) {
    if (error instanceof errorType) {
      return error;
    }

    throw error;
  }

  throw new Error("Expected the action to throw.");
}

describe("createProject", () => {
  it("builds the project, stores it and returns it", () => {
    const projectStore = new InMemoryProjectStore();

    const project = createProject(
      new ScriptedProjectIdSource(firstId),
      projectStore,
      "  Checkout redesign ",
    );

    expect(project.id.value).toBe(firstId);
    expect(project.name.value).toBe("Checkout redesign");
    expect(describeProjects(projectStore.list())).toStrictEqual([
      `${firstId} Checkout redesign`,
    ]);
  });

  it("takes each identifier from the identifier source", () => {
    const projectStore = new InMemoryProjectStore();
    const projectIdSource = new ScriptedProjectIdSource(secondId, firstId);

    const first = createProject(projectIdSource, projectStore, "Storefront");
    const second = createProject(projectIdSource, projectStore, "Checkout");

    expect(first.id.value).toBe(secondId);
    expect(second.id.value).toBe(firstId);
  });

  it("creates separate projects that share a display name", () => {
    const projectStore = new InMemoryProjectStore();
    const projectIdSource = new ScriptedProjectIdSource(firstId, secondId);

    createProject(projectIdSource, projectStore, "Storefront");
    createProject(projectIdSource, projectStore, "Storefront");

    expect(describeProjects(projectStore.list())).toStrictEqual([
      `${firstId} Storefront`,
      `${secondId} Storefront`,
    ]);
  });

  it.each(["", " ", "\t\n"])(
    "rejects the blank name %j and stores nothing",
    (name) => {
      const projectStore = new InMemoryProjectStore();
      const projectIdSource = new ScriptedProjectIdSource(firstId);

      const error = thrownBy(WorkspaceValidationError, () =>
        createProject(projectIdSource, projectStore, name),
      );

      expect(error.code).toBe("invalid_project_name");
      expect(projectStore.list()).toHaveLength(0);
    },
  );

  it("does not take an identifier for a rejected name", () => {
    const projectStore = new InMemoryProjectStore();
    const projectIdSource = new ScriptedProjectIdSource(firstId);

    thrownBy(WorkspaceValidationError, () =>
      createProject(projectIdSource, projectStore, " "),
    );
    const project = createProject(projectIdSource, projectStore, "Storefront");

    expect(project.id.value).toBe(firstId);
  });

  it("fails on an identifier that is already stored and never overwrites", () => {
    const projectStore = new InMemoryProjectStore();
    const projectIdSource = new ScriptedProjectIdSource(firstId, firstId);
    createProject(projectIdSource, projectStore, "Checkout redesign");

    const error = thrownBy(DuplicateProjectIdError, () =>
      createProject(projectIdSource, projectStore, "Storefront"),
    );

    expect(error).not.toBeInstanceOf(WorkspaceValidationError);
    expect(error.projectId.value).toBe(firstId);
    expect(error.message).not.toContain(firstId);
    expect(describeProjects(projectStore.list())).toStrictEqual([
      `${firstId} Checkout redesign`,
    ]);
  });
});

describe("getProject", () => {
  it("returns the project with the requested identifier", () => {
    const projectStore = new InMemoryProjectStore();
    const projectIdSource = new ScriptedProjectIdSource(firstId, secondId);
    createProject(projectIdSource, projectStore, "Checkout redesign");
    createProject(projectIdSource, projectStore, "Storefront");

    const project = getProject(projectStore, ProjectId.from(secondId));

    expect(project.id.value).toBe(secondId);
    expect(project.name.value).toBe("Storefront");
  });

  it("fails with ProjectNotFoundError when no project is stored", () => {
    const projectStore = new InMemoryProjectStore();

    const error = thrownBy(ProjectNotFoundError, () =>
      getProject(projectStore, ProjectId.from(firstId)),
    );

    expect(error).not.toBeInstanceOf(WorkspaceValidationError);
    expect(error.projectId.value).toBe(firstId);
    expect(error.message).not.toContain(firstId);
  });

  it("fails with ProjectNotFoundError instead of returning another project", () => {
    const projectStore = new InMemoryProjectStore();
    createProject(
      new ScriptedProjectIdSource(firstId),
      projectStore,
      "Checkout redesign",
    );

    const error = thrownBy(ProjectNotFoundError, () =>
      getProject(projectStore, ProjectId.from(secondId)),
    );

    expect(error.projectId.value).toBe(secondId);
  });
});

describe("listProjects", () => {
  it("returns no project when none is stored", () => {
    expect(listProjects(new InMemoryProjectStore())).toHaveLength(0);
  });

  it("returns every stored project exactly once, whatever the order", () => {
    const projectStore = new InMemoryProjectStore();
    const projectIdSource = new ScriptedProjectIdSource(
      secondId,
      thirdId,
      firstId,
    );
    createProject(projectIdSource, projectStore, "Checkout redesign");
    createProject(projectIdSource, projectStore, "Storefront");
    createProject(projectIdSource, projectStore, "Checkout redesign");

    expect(describeProjects(listProjects(projectStore))).toStrictEqual([
      `${firstId} Checkout redesign`,
      `${secondId} Checkout redesign`,
      `${thirdId} Storefront`,
    ]);
  });
});

describe("deleteProject", () => {
  function setup(inUse = false) {
    const store = new InMemoryProjectStore();
    const project = createProject(
      new ScriptedProjectIdSource(firstId),
      store,
      "Checkout",
    );
    const erased: string[] = [];
    const released: string[][] = [];
    const ports = {
      projectStore: store,
      projectActivity: { isInUse: () => inUse },
      projectEraser: {
        eraseProject: (id: ProjectId) => {
          erased.push(id.value);
          return ["a".repeat(64), "b".repeat(64)];
        },
      },
      storageReclaimer: {
        release: (digests: readonly string[]) => {
          released.push([...digests]);
          return Promise.resolve();
        },
      },
    };
    return { ports, project, erased, released };
  }

  it("erases the project and releases the content its evidence referred to", async () => {
    const { ports, project, erased, released } = setup();

    await deleteProject(ports, project.id);

    expect(erased).toStrictEqual([firstId]);
    expect(released).toStrictEqual([["a".repeat(64), "b".repeat(64)]]);
  });

  it("refuses a project in use and erases nothing", async () => {
    const { ports, project, erased, released } = setup(true);

    await expect(deleteProject(ports, project.id)).rejects.toThrow(
      ProjectInUseError,
    );
    expect(erased).toStrictEqual([]);
    expect(released).toStrictEqual([]);
  });

  it("reports a project that does not exist, or that is gone when erased", async () => {
    const { ports, erased } = setup();

    await expect(
      deleteProject(ports, ProjectId.from(secondId)),
    ).rejects.toThrow(ProjectNotFoundError);
    expect(erased).toStrictEqual([]);

    const { ports: racing, project } = setup();
    await expect(
      deleteProject(
        { ...racing, projectEraser: { eraseProject: () => undefined } },
        project.id,
      ),
    ).rejects.toThrow(ProjectNotFoundError);
  });
});
