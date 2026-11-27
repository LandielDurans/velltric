import { describe, expect, it } from "vitest";

import { Project } from "./project.js";
import { ProjectId } from "./project-id.js";
import { ProjectName } from "./project-name.js";

function projectWith(id: string, name: string): Project {
  return Project.create({
    id: ProjectId.from(id),
    name: ProjectName.from(name),
  });
}

describe("Project", () => {
  it("is created with the supplied identity and display name", () => {
    const id = ProjectId.from("project-1");
    const name = ProjectName.from("Checkout redesign");

    const project = Project.create({ id, name });

    expect(project.id.equals(id)).toBe(true);
    expect(project.name.equals(name)).toBe(true);
  });

  it("does not derive its identity from its display name", () => {
    const first = projectWith("project-1", "Checkout redesign");
    const second = projectWith("project-2", "Checkout redesign");

    expect(first.name.equals(second.name)).toBe(true);
    expect(first.id.equals(second.id)).toBe(false);
    expect(first.isSameProjectAs(second)).toBe(false);
  });

  it("is the same project as any instance sharing its identity", () => {
    const original = projectWith("project-1", "Checkout redesign");
    const sameIdentity = projectWith("project-1", "Storefront");

    expect(original.isSameProjectAs(sameIdentity)).toBe(true);
    expect(sameIdentity.isSameProjectAs(original)).toBe(true);
  });

  it("keeps its identity when renamed", () => {
    const original = projectWith("project-1", "Checkout redesign");

    const renamed = original.rename(ProjectName.from("Storefront"));

    expect(renamed.id.equals(original.id)).toBe(true);
    expect(renamed.isSameProjectAs(original)).toBe(true);
    expect(renamed.name.value).toBe("Storefront");
  });

  it("does not change the original instance when renamed", () => {
    const original = projectWith("project-1", "Checkout redesign");

    original.rename(ProjectName.from("Storefront"));

    expect(original.name.value).toBe("Checkout redesign");
  });
});
