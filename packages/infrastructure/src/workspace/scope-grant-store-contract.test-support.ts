import {
  Project,
  ProjectId,
  ProjectName,
  ProjectNotFoundError,
  type ProjectStore,
  ScopeGrant,
  ScopeGrantExistsError,
  ScopeGrantId,
  type ScopeGrantStore,
  ScopeOrigin,
  ScopePathPrefix,
} from "@velltric/core";
import { describe, expect, it } from "vitest";

import { WhatwgUrlParser } from "./whatwg-url-parser.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const missingProject = "01890000-0000-7000-8000-00000000000f";
const grant1 = "01890000-0000-7000-8000-000000000001";
const grant2 = "01890000-0000-7000-8000-000000000002";
const grant3 = "01890000-0000-7000-8000-000000000003";
const parser = new WhatwgUrlParser();

function grant(
  id: string,
  projectId: string,
  origin: string,
  pathPrefix = "/",
  allowPrivateNetwork = false,
): ScopeGrant {
  return ScopeGrant.create({
    id: ScopeGrantId.from(id),
    projectId: ProjectId.from(projectId),
    origin: ScopeOrigin.from(origin, parser.parse(origin)),
    pathPrefix: ScopePathPrefix.from(pathPrefix),
    allowPrivateNetwork,
  });
}

function describeGrants(grants: readonly ScopeGrant[]): string[] {
  return grants
    .map(
      (stored) =>
        `${stored.id.value} ${stored.projectId.value} ${stored.origin.value} ${stored.pathPrefix.value} ${String(stored.allowPrivateNetwork)}`,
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
 * Runs the observable statements of the `ScopeGrantStore` contract against
 * stores created by `create`. Each call must return new, empty stores sharing
 * one database; projects A and B are added before each test.
 */
export function describeScopeGrantStoreContract(
  label: string,
  create: () => { projects: ProjectStore; scopeGrants: ScopeGrantStore },
): void {
  function setup(): ScopeGrantStore {
    const { projects, scopeGrants } = create();
    for (const id of [projectA, projectB]) {
      projects.add(
        Project.create({ id: ProjectId.from(id), name: ProjectName.from("P") }),
      );
    }
    return scopeGrants;
  }

  const list = (store: ScopeGrantStore, projectId: string) =>
    describeGrants(store.listGrants(ProjectId.from(projectId)));

  describe(`ScopeGrantStore contract: ${label}`, () => {
    it("lists an added grant with every attribute", () => {
      const store = setup();

      store.addGrant(
        grant(grant1, projectA, "http://[::1]:3000", "/app", true),
      );
      store.addGrant(grant(grant2, projectA, "https://app.example"));

      expect(list(store, projectA)).toStrictEqual([
        `${grant1} ${projectA} http://[::1]:3000 /app true`,
        `${grant2} ${projectA} https://app.example / false`,
      ]);
    });

    it("lists only the grants of the requested project", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example"));
      store.addGrant(grant(grant2, projectB, "https://a.example"));

      expect(list(store, projectA)).toStrictEqual([
        `${grant1} ${projectA} https://a.example / false`,
      ]);
      expect(list(store, projectB)).toStrictEqual([
        `${grant2} ${projectB} https://a.example / false`,
      ]);
    });

    it("refuses a second grant with the same origin and prefix and changes nothing", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example", "/app"));

      const error = thrownBy(() => {
        store.addGrant(
          grant(grant2, projectA, "https://a.example", "/app", true),
        );
      });

      expect(error).toBeInstanceOf(ScopeGrantExistsError);
      expect(error).toHaveProperty("projectId.value", projectA);
      expect(list(store, projectA)).toStrictEqual([
        `${grant1} ${projectA} https://a.example /app false`,
      ]);
    });

    it("accepts other prefixes, other origins and other projects", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example", "/app"));
      store.addGrant(grant(grant2, projectA, "https://a.example", "/other"));
      store.addGrant(grant(grant3, projectB, "https://a.example", "/app"));

      expect(store.listGrants(ProjectId.from(projectA))).toHaveLength(2);
      expect(store.listGrants(ProjectId.from(projectB))).toHaveLength(1);
    });

    it("refuses a grant for a project that is not stored", () => {
      const store = setup();

      const error = thrownBy(() => {
        store.addGrant(grant(grant1, missingProject, "https://a.example"));
      });

      expect(error).toBeInstanceOf(ProjectNotFoundError);
      expect(list(store, missingProject)).toStrictEqual([]);
    });

    it("removes a grant of the project and reports it", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example"));
      store.addGrant(grant(grant2, projectA, "https://b.example"));

      expect(
        store.removeGrant(ProjectId.from(projectA), ScopeGrantId.from(grant1)),
      ).toBe(true);
      expect(list(store, projectA)).toStrictEqual([
        `${grant2} ${projectA} https://b.example / false`,
      ]);
    });

    it("does not remove a grant through another project, nor an unknown one", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example"));

      expect(
        store.removeGrant(ProjectId.from(projectB), ScopeGrantId.from(grant1)),
      ).toBe(false);
      expect(
        store.removeGrant(ProjectId.from(projectA), ScopeGrantId.from(grant2)),
      ).toBe(false);
      expect(store.listGrants(ProjectId.from(projectA))).toHaveLength(1);
    });

    it("accepts the same grant again after it is removed", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example"));
      store.removeGrant(ProjectId.from(projectA), ScopeGrantId.from(grant1));

      store.addGrant(grant(grant2, projectA, "https://a.example"));

      expect(store.listGrants(ProjectId.from(projectA))).toHaveLength(1);
    });

    it("returns a listing that later additions do not change", () => {
      const store = setup();
      store.addGrant(grant(grant1, projectA, "https://a.example"));

      const listing = store.listGrants(ProjectId.from(projectA));
      store.addGrant(grant(grant2, projectA, "https://b.example"));

      expect(listing).toHaveLength(1);
    });
  });
}
