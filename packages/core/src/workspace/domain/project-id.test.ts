import { describe, expect, it } from "vitest";

import { ProjectId } from "./project-id.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

describe("ProjectId", () => {
  it("keeps the supplied value exactly as given", () => {
    expect(ProjectId.from("project-1").value).toBe("project-1");
    expect(ProjectId.from(" Project-1 ").value).toBe(" Project-1 ");
  });

  it("equals another identifier holding the same value", () => {
    expect(
      ProjectId.from("project-1").equals(ProjectId.from("project-1")),
    ).toBe(true);
  });

  it("differs from an identifier holding any other value", () => {
    const id = ProjectId.from("project-1");

    expect(id.equals(ProjectId.from("project-2"))).toBe(false);
    expect(id.equals(ProjectId.from("PROJECT-1"))).toBe(false);
  });

  it.each(["", " ", "\t\n"])("rejects the blank value %j", (value) => {
    expect(() => ProjectId.from(value)).toThrow(WorkspaceValidationError);
    expect(() => ProjectId.from(value)).toThrow(
      expect.objectContaining({ code: "invalid_project_id" }),
    );
  });
});
