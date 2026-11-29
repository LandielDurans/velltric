import { z } from "zod";

/**
 * Wire contract of the HTTP API, version 1 (`/api/v1`). These shapes are
 * separate from the domain entities.
 */

export const projectBody = z.strictObject({
  id: z.string(),
  name: z.string(),
});

export const createProjectRequest = z.strictObject({
  name: z.string(),
});

export const projectListBody = z.strictObject({
  projects: z.array(projectBody),
});

export const healthBody = z.strictObject({
  status: z.literal("ok"),
  instanceId: z.string(),
  version: z.string(),
});

export const referenceRole = z.enum(["primary", "complementary"]);

export const referenceBody = z.strictObject({
  id: z.string(),
  projectId: z.string(),
  role: referenceRole,
  url: z.string(),
});

export const addReferenceRequest = z.strictObject({
  url: z.string(),
  role: referenceRole,
});

export const referenceListBody = z.strictObject({
  references: z.array(referenceBody),
});

export const errorBody = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ProjectBody = z.infer<typeof projectBody>;
export type CreateProjectRequest = z.infer<typeof createProjectRequest>;
export type ProjectListBody = z.infer<typeof projectListBody>;
export type HealthBody = z.infer<typeof healthBody>;
export type ErrorBody = z.infer<typeof errorBody>;
export type ReferenceBody = z.infer<typeof referenceBody>;
export type AddReferenceRequest = z.infer<typeof addReferenceRequest>;
export type ReferenceListBody = z.infer<typeof referenceListBody>;
