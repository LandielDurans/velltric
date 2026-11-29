import { describe, expect, it } from "vitest";

import { ProjectId } from "./project-id.js";
import { Reference } from "./reference.js";
import { ReferenceId } from "./reference-id.js";
import { referenceRoleFrom } from "./reference-role.js";
import { ReferenceUrl } from "./reference-url.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

const parts = {
  scheme: "https",
  username: "",
  password: "",
  host: "app.example.com",
  port: "",
  path: "/",
  hasQuery: false,
  hasFragment: false,
};
const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";

describe("ReferenceId", () => {
  it("accepts a canonical lowercase UUID version 7", () => {
    expect(ReferenceId.from(firstId).value).toBe(firstId);
  });

  it.each([
    "",
    "reference-1",
    "01890000-0000-7000-a000-00000000000a".toUpperCase(),
    "01890000-0000-4000-8000-000000000001",
  ])("rejects %j", (value) => {
    expect(() => ReferenceId.from(value)).toThrow(WorkspaceValidationError);
    expect(() => ReferenceId.from(value)).toThrow(
      expect.objectContaining({ code: "invalid_reference_id" }),
    );
  });
});

describe("referenceRoleFrom", () => {
  it.each(["primary", "complementary"])("accepts %s", (role) => {
    expect(referenceRoleFrom(role)).toBe(role);
  });

  it.each(["", "Primary", "secondary", " primary"])("rejects %j", (role) => {
    expect(() => referenceRoleFrom(role)).toThrow(
      expect.objectContaining({ code: "invalid_reference_role" }),
    );
  });
});

describe("Reference", () => {
  it("keeps its identity, project, role and URL", () => {
    const reference = Reference.create({
      id: ReferenceId.from(firstId),
      projectId: ProjectId.from(secondId),
      role: "primary",
      url: ReferenceUrl.from("t", parts),
    });

    expect(reference.id.value).toBe(firstId);
    expect(reference.projectId.value).toBe(secondId);
    expect(reference.role).toBe("primary");
    expect(reference.url.value).toBe("https://app.example.com/");
  });

  it("is the same reference as any instance with its identifier, whatever the URL", () => {
    const make = (path: string) =>
      Reference.create({
        id: ReferenceId.from(firstId),
        projectId: ProjectId.from(secondId),
        role: "complementary",
        url: ReferenceUrl.from("t", { ...parts, path }),
      });

    expect(make("/a").isSameReferenceAs(make("/b"))).toBe(true);
  });
});
