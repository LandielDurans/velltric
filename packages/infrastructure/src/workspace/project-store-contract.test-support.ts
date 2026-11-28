import {
  DuplicateProjectIdError,
  Project,
  ProjectId,
  ProjectName,
  type ProjectStore,
  WorkspaceValidationError,
} from "@velltric/core";
import { describe, expect, it } from "vitest";

const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";
const thirdId = "01890000-0000-7000-8000-000000000003";

function project(id: string, name: string): Project {
  return Project.create({
    id: ProjectId.from(id),
    name: ProjectName.from(name),
  });
}

/** Order-independent view of a listing: one "identifier name" entry each. */
function describeProjects(projects: readonly Project[]): string[] {
  return projects
    .map((stored) => `${stored.id.value} ${stored.name.value}`)
    .toSorted();
}

/**
 * Runs the observable statements of the `ProjectStore` contract documented in
 * `@velltric/core` against stores created by `createStore`. Each call must
 * return a new, empty store; the caller is responsible for releasing it.
 */
export function describeProjectStoreContract(
  label: string,
  createStore: () => ProjectStore,
): void {
  describe(`ProjectStore contract: ${label}`, () => {
    it("finds an added project with its identifier and display name", () => {
      const store = createStore();

      store.add(project(firstId, "Checkout redesign"));

      const found = store.findById(ProjectId.from(firstId));
      expect(found?.id.value).toBe(firstId);
      expect(found?.name.value).toBe("Checkout redesign");
    });

    it("lists an added project exactly once", () => {
      const store = createStore();

      store.add(project(firstId, "Checkout redesign"));

      expect(describeProjects(store.list())).toStrictEqual([
        `${firstId} Checkout redesign`,
      ]);
    });

    it("finds each project by its own identifier among several", () => {
      const store = createStore();
      store.add(project(firstId, "Checkout redesign"));
      store.add(project(secondId, "Storefront"));
      store.add(project(thirdId, "Billing"));

      for (const [id, name] of [
        [secondId, "Storefront"],
        [firstId, "Checkout redesign"],
        [thirdId, "Billing"],
      ] as const) {
        const found = store.findById(ProjectId.from(id));

        expect(found?.id.value).toBe(id);
        expect(found?.name.value).toBe(name);
      }
    });

    it("returns undefined for an identifier that is not stored", () => {
      const store = createStore();
      store.add(project(firstId, "Checkout redesign"));

      expect(store.findById(ProjectId.from(secondId))).toBeUndefined();
    });

    it("rejects a duplicate identifier and keeps the stored project", () => {
      const store = createStore();
      store.add(project(firstId, "Checkout redesign"));

      let failure: unknown;
      try {
        store.add(project(firstId, "Storefront"));
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(DuplicateProjectIdError);
      expect(failure).not.toBeInstanceOf(WorkspaceValidationError);
      expect(describeProjects(store.list())).toStrictEqual([
        `${firstId} Checkout redesign`,
      ]);
    });

    it("reports the duplicate identifier without putting it in the message", () => {
      const store = createStore();
      store.add(project(firstId, "Checkout redesign"));

      try {
        store.add(project(firstId, "Storefront"));
        expect.unreachable("The duplicate identifier was accepted.");
      } catch (error) {
        if (!(error instanceof DuplicateProjectIdError)) {
          throw error;
        }

        expect(error.projectId.value).toBe(firstId);
        expect(error.message).not.toContain(firstId);
      }
    });

    it("keeps projects that share a display name as separate entries", () => {
      const store = createStore();

      store.add(project(firstId, "Storefront"));
      store.add(project(secondId, "Storefront"));

      expect(describeProjects(store.list())).toStrictEqual([
        `${firstId} Storefront`,
        `${secondId} Storefront`,
      ]);
    });

    it("lists nothing when no project is stored", () => {
      expect(createStore().list()).toStrictEqual([]);
    });

    it("lists every stored project exactly once, whatever the order", () => {
      const store = createStore();

      store.add(project(secondId, "Storefront"));
      store.add(project(thirdId, "Checkout redesign"));
      store.add(project(firstId, "Checkout redesign"));

      expect(describeProjects(store.list())).toStrictEqual([
        `${firstId} Checkout redesign`,
        `${secondId} Storefront`,
        `${thirdId} Checkout redesign`,
      ]);
    });

    it("returns a listing that later additions do not change", () => {
      const store = createStore();
      store.add(project(firstId, "Checkout redesign"));

      const listing = store.list();
      store.add(project(secondId, "Storefront"));

      expect(describeProjects(listing)).toStrictEqual([
        `${firstId} Checkout redesign`,
      ]);
      expect(store.list()).toHaveLength(2);
    });

    it("does not change the store when finding or listing", () => {
      const store = createStore();
      store.add(project(firstId, "Checkout redesign"));

      store.findById(ProjectId.from(firstId));
      store.findById(ProjectId.from(secondId));
      store.list();

      expect(describeProjects(store.list())).toStrictEqual([
        `${firstId} Checkout redesign`,
      ]);
    });
  });
}
