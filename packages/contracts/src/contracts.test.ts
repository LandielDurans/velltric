import { describe, expect, it } from "vitest";

import {
  createProjectRequest,
  daemonStateSchema,
  errorBody,
  healthBody,
  projectBody,
  projectListBody,
} from "./index.js";

const state = {
  schemaVersion: 1,
  instanceId: "01890000-0000-7000-8000-000000000001",
  pid: 4321,
  port: 43210,
  token: "token",
  startedAt: "2026-11-29T12:00:00.000Z",
  version: "0.0.0",
};

describe("HTTP API contract", () => {
  it("accepts the documented shapes", () => {
    expect(projectBody.safeParse({ id: "a", name: "b" }).success).toBe(true);
    expect(createProjectRequest.safeParse({ name: "b" }).success).toBe(true);
    expect(
      projectListBody.safeParse({ projects: [{ id: "a", name: "b" }] }).success,
    ).toBe(true);
    expect(
      healthBody.safeParse({ status: "ok", instanceId: "i", version: "v" })
        .success,
    ).toBe(true);
    expect(
      errorBody.safeParse({ error: { code: "c", message: "m" } }).success,
    ).toBe(true);
    expect(
      errorBody.safeParse({ error: { code: "c", message: "m", details: [1] } })
        .success,
    ).toBe(true);
  });

  it.each([
    [
      "a project with an extra field",
      projectBody,
      { id: "a", name: "b", x: 1 },
    ],
    ["a project without a name", projectBody, { id: "a" }],
    ["a create request with a number", createProjectRequest, { name: 1 }],
    [
      "a create request with an extra field",
      createProjectRequest,
      { name: "b", id: "a" },
    ],
    [
      "a health body with another status",
      healthBody,
      { status: "down", instanceId: "i", version: "v" },
    ],
    ["an error body without a code", errorBody, { error: { message: "m" } }],
    ["a list that is not an array", projectListBody, { projects: {} }],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("daemon state contract", () => {
  it("accepts schema version 1", () => {
    expect(daemonStateSchema.safeParse(state).success).toBe(true);
  });

  it.each([
    ["another schema version", { ...state, schemaVersion: 2 }],
    ["an extra field", { ...state, extra: true }],
    ["a port out of range", { ...state, port: 70000 }],
    ["an empty token", { ...state, token: "" }],
    ["a start time that is not ISO 8601", { ...state, startedAt: "yesterday" }],
  ])("rejects %s", (_description, value) => {
    expect(daemonStateSchema.safeParse(value).success).toBe(false);
  });
});
