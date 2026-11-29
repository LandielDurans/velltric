import {
  DuplicateReferenceIdError,
  PrimaryReferenceExistsError,
  Project,
  ProjectId,
  ProjectName,
  ProjectNotFoundError,
  type ProjectStore,
  Reference,
  ReferenceId,
  type ReferenceRole,
  type ReferenceStore,
  ReferenceUrl,
  WorkspaceValidationError,
} from "@velltric/core";
import { describe, expect, it } from "vitest";

import { WhatwgUrlParser } from "./whatwg-url-parser.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const missingProject = "01890000-0000-7000-8000-00000000000f";
const ref1 = "01890000-0000-7000-8000-000000000001";
const ref2 = "01890000-0000-7000-8000-000000000002";
const ref3 = "01890000-0000-7000-8000-000000000003";
const parser = new WhatwgUrlParser();

function reference(
  id: string,
  projectId: string,
  role: ReferenceRole,
  url: string,
): Reference {
  return Reference.create({
    id: ReferenceId.from(id),
    projectId: ProjectId.from(projectId),
    role,
    url: ReferenceUrl.from(url, parser.parse(url)),
  });
}

function describeReferences(references: readonly Reference[]): string[] {
  return references
    .map(
      (stored) =>
        `${stored.id.value} ${stored.projectId.value} ${stored.role} ${stored.url.value}`,
    )
    .toSorted();
}

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the action to throw.");
}

/**
 * Runs the observable statements of the `ReferenceStore` contract against
 * stores created by `create`. Each call must return new, empty stores sharing
 * one database; projects A and B are added before each test.
 */
export function describeReferenceStoreContract(
  label: string,
  create: () => { projects: ProjectStore; references: ReferenceStore },
): void {
  function setup(): ReferenceStore {
    const { projects, references } = create();
    for (const id of [projectA, projectB]) {
      projects.add(
        Project.create({ id: ProjectId.from(id), name: ProjectName.from("P") }),
      );
    }
    return references;
  }

  describe(`ReferenceStore contract: ${label}`, () => {
    it("lists an added reference with its identifier, project, role and URL", () => {
      const store = setup();

      store.addReference(
        reference(ref1, projectA, "primary", "https://app.example/home"),
      );

      expect(
        describeReferences(store.listReferences(ProjectId.from(projectA))),
      ).toStrictEqual([`${ref1} ${projectA} primary https://app.example/home`]);
    });

    it("lists only the references of the requested project", () => {
      const store = setup();
      store.addReference(
        reference(ref1, projectA, "primary", "https://a.example/"),
      );
      store.addReference(
        reference(ref2, projectB, "primary", "https://b.example/"),
      );
      store.addReference(
        reference(ref3, projectA, "complementary", "https://c.example/"),
      );

      expect(
        describeReferences(store.listReferences(ProjectId.from(projectA))),
      ).toStrictEqual([
        `${ref1} ${projectA} primary https://a.example/`,
        `${ref3} ${projectA} complementary https://c.example/`,
      ]);
      expect(
        describeReferences(store.listReferences(ProjectId.from(projectB))),
      ).toStrictEqual([`${ref2} ${projectB} primary https://b.example/`]);
    });

    it("lists nothing for a project without references", () => {
      expect(setup().listReferences(ProjectId.from(projectA))).toStrictEqual(
        [],
      );
    });

    it("rejects a second primary reference in a project and changes nothing", () => {
      const store = setup();
      store.addReference(
        reference(ref1, projectA, "primary", "https://a.example/"),
      );

      const error = thrownBy(() => {
        store.addReference(
          reference(ref2, projectA, "primary", "https://b.example/"),
        );
      });

      expect(error).toBeInstanceOf(PrimaryReferenceExistsError);
      expect(error).not.toBeInstanceOf(WorkspaceValidationError);
      expect(error).toHaveProperty("projectId.value", projectA);
      expect(store.listReferences(ProjectId.from(projectA))).toHaveLength(1);
    });

    it("accepts several complementary references and one primary per project", () => {
      const store = setup();
      store.addReference(
        reference(ref1, projectA, "complementary", "https://a.example/"),
      );
      store.addReference(
        reference(ref2, projectA, "complementary", "https://a.example/"),
      );
      store.addReference(
        reference(ref3, projectB, "primary", "https://a.example/"),
      );

      expect(store.listReferences(ProjectId.from(projectA))).toHaveLength(2);
      expect(store.listReferences(ProjectId.from(projectB))).toHaveLength(1);
    });

    it("rejects a duplicate identifier and keeps the stored reference", () => {
      const store = setup();
      store.addReference(
        reference(ref1, projectA, "complementary", "https://a.example/"),
      );

      const error = thrownBy(() => {
        store.addReference(
          reference(ref1, projectB, "complementary", "https://b.example/"),
        );
      });

      expect(error).toBeInstanceOf(DuplicateReferenceIdError);
      expect(
        describeReferences(store.listReferences(ProjectId.from(projectA))),
      ).toStrictEqual([`${ref1} ${projectA} complementary https://a.example/`]);
      expect(store.listReferences(ProjectId.from(projectB))).toStrictEqual([]);
    });

    it("rejects a reference to a project that is not stored", () => {
      const store = setup();

      const error = thrownBy(() => {
        store.addReference(
          reference(ref1, missingProject, "primary", "https://a.example/"),
        );
      });

      expect(error).toBeInstanceOf(ProjectNotFoundError);
      expect(
        store.listReferences(ProjectId.from(missingProject)),
      ).toStrictEqual([]);
    });

    it("returns a listing that later additions do not change", () => {
      const store = setup();
      store.addReference(
        reference(ref1, projectA, "primary", "https://a.example/"),
      );

      const listing = store.listReferences(ProjectId.from(projectA));
      store.addReference(
        reference(ref2, projectA, "complementary", "https://b.example/"),
      );

      expect(listing).toHaveLength(1);
    });
  });
}
