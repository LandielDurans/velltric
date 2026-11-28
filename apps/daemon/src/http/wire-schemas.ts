import { z } from "zod";

/**
 * Wire contract of the project API, version 1. These shapes are separate from
 * the domain entities; they move to a shared contracts package when a second
 * consumer exists.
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

export const errorBody = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ProjectBody = z.infer<typeof projectBody>;
export type ErrorBody = z.infer<typeof errorBody>;
