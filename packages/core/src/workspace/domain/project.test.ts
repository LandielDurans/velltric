import { describe, expect, it } from "vitest";

import { Project } from "./project.js";
import { ProjectId } from "./project-id.js";
import { ProjectName } from "./project-name.js";

const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";

function projectWith(id: string, name: string): Project {
  return Project.create({
    id: ProjectId.from(id),
    name: ProjectName.from(name),
  });
}

describe("Project", () => {
  it("is created with the supplied identity and display name", () => {
    const id = ProjectId.from(firstId);
    const name = ProjectName.from("Checkout redesign");

    const project = Project.create({ id, name });

    expect(project.id.equals(id)).toBe(true);
    expect(project.name.equals(name)).toBe(true);
  });

  it("does not derive its identity from its display name", () => {
    const first = projectWith(firstId, "Checkout redesign");
    const second = projectWith(secondId, "Checkout redesign");

    expect(first.name.equals(second.name)).toBe(true);
    expect(first.id.equals(second.id)).toBe(false);
    expect(first.isSameProjectAs(second)).toBe(false);
  });

  it("is the same project as any instance sharing its identity", () => {
    const original = projectWith(firstId, "Checkout redesign");
    const sameIdentity = projectWith(firstId, "Storefront");

    expect(original.isSameProjectAs(sameIdentity)).toBe(true);
    expect(sameIdentity.isSameProjectAs(original)).toBe(true);
  });

  it("keeps its identity when renamed", () => {
    const original = projectWith(firstId, "Checkout redesign");

    const renamed = original.rename(ProjectName.from("Storefront"));

    expect(renamed.id.equals(original.id)).toBe(true);
    expect(renamed.isSameProjectAs(original)).toBe(true);
    expect(renamed.name.value).toBe("Storefront");
  });

  it("does not change the original instance when renamed", () => {
    const original = projectWith(firstId, "Checkout redesign");

    original.rename(ProjectName.from("Storefront"));

    expect(original.name.value).toBe("Checkout redesign");
  });
});
