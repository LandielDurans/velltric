import { WorkspaceValidationError } from "./workspace-validation-error.js";

/**
 * Role of a reference in its project. A project has at most one primary
 * reference; every other reference is complementary.
 */
export type ReferenceRole = "primary" | "complementary";

const roles: readonly ReferenceRole[] = ["primary", "complementary"];

/** Reads a role from text, rejecting anything other than the two roles. */
export function referenceRoleFrom(value: string): ReferenceRole {
  const role = roles.find((candidate) => candidate === value);

  if (role === undefined) {
    throw new WorkspaceValidationError(
      "invalid_reference_role",
      "A reference role must be primary or complementary.",
    );
  }

  return role;
}
