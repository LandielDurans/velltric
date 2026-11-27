import { describe, expect, it } from "vitest";

import { ProjectId } from "./project-id.js";
import { WorkspaceValidationError } from "./workspace-validation-error.js";

const validId = "017f22e2-79b0-7cc3-98c4-dc0c0c07398f";
const otherValidId = "01890000-0000-7000-8000-000000000001";

// Asserting the exact constant message also proves that the message never
// contains the rejected value.
function expectRejected(value: string): void {
  expect(() => ProjectId.from(value)).toThrow(WorkspaceValidationError);
  expect(() => ProjectId.from(value)).toThrow(
    expect.objectContaining({
      code: "invalid_project_id",
      message:
        "A project identifier must be a UUID version 7 in canonical lowercase form.",
    }),
  );
}

describe("ProjectId", () => {
  it.each([
    validId,
    otherValidId,
    "00000000-0000-7000-8000-000000000000",
    "ffffffff-ffff-7fff-bfff-ffffffffffff",
  ])("keeps the lowercase UUID version 7 %j exactly as given", (value) => {
    expect(ProjectId.from(value).value).toBe(value);
  });

  it.each(["8", "9", "a", "b"])(
    "accepts the RFC 9562 variant digit %j",
    (variant) => {
      const value = `01890000-0000-7000-${variant}000-000000000001`;

      expect(ProjectId.from(value).value).toBe(value);
    },
  );

  it("equals another identifier holding the same value", () => {
    expect(ProjectId.from(validId).equals(ProjectId.from(validId))).toBe(true);
  });

  it("differs from an identifier holding another value", () => {
    expect(ProjectId.from(validId).equals(ProjectId.from(otherValidId))).toBe(
      false,
    );
  });

  it.each(["", " ", "\t\n"])("rejects the blank value %j", (value) => {
    expectRejected(value);
  });

  it.each([
    "017F22E2-79B0-7CC3-98C4-DC0C0C07398F",
    "017f22e2-79b0-7cc3-98c4-dc0c0c07398F",
  ])("rejects the uppercase form %j instead of normalizing it", (value) => {
    expectRejected(value);
  });

  it.each([
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "8",
    "9",
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
  ])("rejects a UUID whose version digit is %j", (version) => {
    expectRejected(`01890000-0000-${version}000-8000-000000000001`);
  });

  it.each(["0", "1", "2", "3", "4", "5", "6", "7", "c", "d", "e", "f"])(
    "rejects a UUID whose variant digit is %j",
    (variant) => {
      expectRejected(`01890000-0000-7000-${variant}000-000000000001`);
    },
  );

  it.each([
    ["a value that is not a UUID", "project-1"],
    ["the Nil UUID", "00000000-0000-0000-0000-000000000000"],
    ["the Max UUID", "ffffffff-ffff-ffff-ffff-ffffffffffff"],
    ["a leading space", " 017f22e2-79b0-7cc3-98c4-dc0c0c07398f"],
    ["a trailing space", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f "],
    ["a trailing line feed", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f\n"],
    ["the form without hyphens", "017f22e279b07cc398c4dc0c0c07398f"],
    ["the form in braces", "{017f22e2-79b0-7cc3-98c4-dc0c0c07398f}"],
    ["the URN form", "urn:uuid:017f22e2-79b0-7cc3-98c4-dc0c0c07398f"],
    ["a value one digit short", "017f22e2-79b0-7cc3-98c4-dc0c0c07398"],
    ["a value one digit long", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f0"],
    ["a misplaced hyphen", "017f22e27-9b0-7cc3-98c4-dc0c0c07398f"],
    ["a non-hexadecimal letter", "017f22e2-79b0-7cc3-98c4-dc0c0c07398g"],
    ["a fullwidth digit", "０017f22e-79b0-7cc3-98c4-dc0c0c07398f"],
  ])("rejects %s", (_description, value) => {
    expectRejected(value);
  });
});
