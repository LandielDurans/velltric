import { describe, expect, it } from "vitest";

import { Project } from "../domain/project.js";
import { ProjectId } from "../domain/project-id.js";
import { ProjectName } from "../domain/project-name.js";
import type { Reference } from "../domain/reference.js";
import { ReferenceId } from "../domain/reference-id.js";
import type { UrlParts } from "../domain/reference-url.js";
import { WorkspaceValidationError } from "../domain/workspace-validation-error.js";
import { addReference } from "./add-reference.js";
import { listReferences } from "./list-references.js";
import { ProjectNotFoundError } from "./project-not-found-error.js";
import type { ProjectStore } from "./project-store.js";
import {
  DuplicateReferenceIdError,
  PrimaryReferenceExistsError,
} from "./reference-errors.js";
import type { ReferenceIdSource } from "./reference-id-source.js";
import type { ReferenceStore } from "./reference-store.js";
import type { UrlParser } from "./url-parser.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const missingProject = "01890000-0000-7000-8000-00000000000f";
const ref1 = "01890000-0000-7000-8000-000000000001";
const ref2 = "01890000-0000-7000-8000-000000000002";
const ref3 = "01890000-0000-7000-8000-000000000003";

class Projects implements ProjectStore {
  readonly #ids = new Set<string>();
  constructor(...ids: string[]) {
    for (const id of ids) this.#ids.add(id);
  }
  add(project: Project): void {
    this.#ids.add(project.id.value);
  }
  findById(id: ProjectId): Project | undefined {
    return this.#ids.has(id.value)
      ? Project.create({ id, name: ProjectName.from("Project") })
      : undefined;
  }
  list(): readonly Project[] {
    return [];
  }
}

class References implements ReferenceStore {
  readonly #references = new Map<string, Reference>();
  readonly lookedUp: string[] = [];
  addReference(reference: Reference): void {
    if (this.#references.has(reference.id.value)) {
      throw new DuplicateReferenceIdError(reference.id);
    }
    if (
      reference.role === "primary" &&
      [...this.#references.values()].some(
        (stored) =>
          stored.role === "primary" &&
          stored.projectId.equals(reference.projectId),
      )
    ) {
      throw new PrimaryReferenceExistsError(reference.projectId);
    }
    this.#references.set(reference.id.value, reference);
  }
  listReferences(projectId: ProjectId): readonly Reference[] {
    this.lookedUp.push(projectId.value);
    return [...this.#references.values()]
      .filter((reference) => reference.projectId.equals(projectId))
      .reverse();
  }
  get size(): number {
    return this.#references.size;
  }
}

class Ids implements ReferenceIdSource {
  readonly #remaining: string[];
  constructor(...values: string[]) {
    this.#remaining = values;
  }
  nextReferenceId(): ReferenceId {
    const next = this.#remaining.shift();
    if (next === undefined) throw new Error("No identifier left.");
    return ReferenceId.from(next);
  }
}

/** Parses only https://<host>/<path> texts, as a minimal stand-in. */
const parser: UrlParser = {
  parse(text: string): UrlParts | undefined {
    const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/.exec(
      text,
    );
    if (match === null) return undefined;
    return {
      scheme: match[1] ?? "",
      username: "",
      password: "",
      host: match[2] ?? "",
      port: "",
      path: match[3] ?? "/",
      hasQuery: match[4] !== undefined,
      hasFragment: match[5] !== undefined,
    };
  },
};

function setup(ids: string[] = [ref1, ref2, ref3]) {
  const projectStore = new Projects(projectA, projectB);
  const referenceStore = new References();
  const ports = {
    projectStore,
    referenceStore,
    referenceIdSource: new Ids(...ids),
    urlParser: parser,
  };
  const add = (
    projectId: string,
    url: string,
    role: "primary" | "complementary",
  ) => addReference(ports, { projectId: ProjectId.from(projectId), url, role });
  return { ports, referenceStore, add };
}

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the action to throw.");
}

describe("addReference", () => {
  it("registers a reference with a normalized URL and the next identifier", () => {
    const { add, referenceStore } = setup();

    const reference = add(projectA, "https://APP.example.com/home", "primary");

    expect(reference.id.value).toBe(ref1);
    expect(reference.projectId.value).toBe(projectA);
    expect(reference.role).toBe("primary");
    expect(reference.url.value).toBe("https://app.example.com/home");
    expect(referenceStore.size).toBe(1);
  });

  it("allows complementary references next to the primary one", () => {
    const { add, referenceStore } = setup();

    add(projectA, "https://a.example/", "primary");
    add(projectA, "https://b.example/", "complementary");
    add(projectA, "https://c.example/", "complementary");

    expect(referenceStore.size).toBe(3);
  });

  it("fails on a second primary reference in the same project, and stores nothing", () => {
    const { add, referenceStore } = setup();
    add(projectA, "https://a.example/", "primary");

    const error = thrownBy(() =>
      add(projectA, "https://b.example/", "primary"),
    );

    expect(error).toBeInstanceOf(PrimaryReferenceExistsError);
    expect(error).not.toBeInstanceOf(WorkspaceValidationError);
    expect(referenceStore.size).toBe(1);
  });

  it("allows one primary reference in each project", () => {
    const { add, referenceStore } = setup();

    add(projectA, "https://a.example/", "primary");
    add(projectB, "https://a.example/", "primary");

    expect(referenceStore.size).toBe(2);
  });

  it("fails with ProjectNotFoundError for a missing project, without taking an identifier", () => {
    const { add, ports } = setup([ref1]);

    expect(
      thrownBy(() => add(missingProject, "https://a.example/", "primary")),
    ).toBeInstanceOf(ProjectNotFoundError);
    expect(ports.referenceIdSource.nextReferenceId().value).toBe(ref1);
  });

  it.each([
    ["text that is not a URL", "not a url"],
    ["a query string", "https://a.example/?token=secret-value"],
    ["a fragment", "https://a.example/#secret-value"],
    ["another scheme", "ftp://a.example/"],
  ])(
    "rejects %s before anything else, without echoing it",
    (_description, url) => {
      const { add, referenceStore, ports } = setup([ref1]);

      const error = thrownBy(() => add(missingProject, url, "primary"));

      expect(error).toBeInstanceOf(WorkspaceValidationError);
      expect(error).toHaveProperty("code", "invalid_reference_url");
      expect(String(error)).not.toContain("secret-value");
      expect(referenceStore.size).toBe(0);
      expect(ports.referenceIdSource.nextReferenceId().value).toBe(ref1);
    },
  );
});

describe("listReferences", () => {
  it("returns only the references of the requested project", () => {
    const { add, ports } = setup();
    add(projectA, "https://a.example/", "primary");
    add(projectB, "https://b.example/", "primary");
    add(projectA, "https://c.example/", "complementary");

    const listed = listReferences(ports, ProjectId.from(projectA))
      .map((reference) => `${reference.role} ${reference.url.value}`)
      .toSorted();

    expect(listed).toStrictEqual([
      "complementary https://c.example/",
      "primary https://a.example/",
    ]);
  });

  it("returns nothing for a project without references", () => {
    const { ports } = setup();

    expect(listReferences(ports, ProjectId.from(projectB))).toStrictEqual([]);
  });

  it("fails with ProjectNotFoundError for a missing project, without reading references", () => {
    const { ports, referenceStore } = setup();

    expect(
      thrownBy(() => listReferences(ports, ProjectId.from(missingProject))),
    ).toBeInstanceOf(ProjectNotFoundError);
    expect(referenceStore.lookedUp).toStrictEqual([]);
  });
});
