import { describe, expect, it } from "vitest";

import { ProjectName } from "./project-name.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

describe("ProjectName", () => {
  it("keeps a non-blank name", () => {
    expect(ProjectName.from("Checkout redesign").value).toBe(
      "Checkout redesign",
    );
  });

  it("trims surrounding whitespace and keeps inner whitespace", () => {
    expect(ProjectName.from("  Checkout  redesign \n").value).toBe(
      "Checkout  redesign",
    );
  });

  it("compares names by value", () => {
    const name = ProjectName.from("Checkout redesign");

    expect(name.equals(ProjectName.from(" Checkout redesign "))).toBe(true);
    expect(name.equals(ProjectName.from("Checkout"))).toBe(false);
  });

  it.each(["", " ", "\t\n"])("rejects the blank name %j", (value) => {
    expect(() => ProjectName.from(value)).toThrow(WorkspaceValidationError);
    expect(() => ProjectName.from(value)).toThrow(
      expect.objectContaining({ code: "invalid_project_name" }),
    );
  });
});
