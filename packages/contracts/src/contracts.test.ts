import { describe, expect, it } from "vitest";

import {
  addReferenceRequest,
  evidenceBody,
  snapshotBody,
  snapshotListBody,
  checkScopeRequest,
  daemonAdminStateSchema,
  grantScopeRequest,
  scopeDecisionBody,
  scopeGrantBody,
  scopeGrantListBody,
  navigateRequest,
  navigationBody,
  sessionBody,
  sessionListBody,
  createProjectRequest,
  referenceBody,
  referenceListBody,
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

describe("reference contract", () => {
  const reference = {
    id: "r",
    projectId: "p",
    role: "primary",
    url: "https://a.example/",
  };

  it("accepts the documented shapes", () => {
    expect(referenceBody.safeParse(reference).success).toBe(true);
    expect(
      referenceListBody.safeParse({ references: [reference] }).success,
    ).toBe(true);
    expect(
      addReferenceRequest.safeParse({
        url: "https://a.example/",
        role: "complementary",
      }).success,
    ).toBe(true);
  });

  it.each([
    ["an unknown role", referenceBody, { ...reference, role: "secondary" }],
    ["an extra field", referenceBody, { ...reference, scope: "all" }],
    [
      "a request without a role",
      addReferenceRequest,
      { url: "https://a.example/" },
    ],
    [
      "a request with an extra field",
      addReferenceRequest,
      { url: "u", role: "primary", x: 1 },
    ],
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

describe("scope contract", () => {
  const grant = {
    id: "g",
    projectId: "p",
    origin: "https://a.example",
    pathPrefix: "/",
    allowPrivateNetwork: false,
  };

  it("accepts the documented shapes", () => {
    expect(scopeGrantBody.safeParse(grant).success).toBe(true);
    expect(scopeGrantListBody.safeParse({ grants: [grant] }).success).toBe(
      true,
    );
    expect(grantScopeRequest.safeParse({ origin: "o" }).success).toBe(true);
    expect(
      grantScopeRequest.safeParse({
        origin: "o",
        pathPrefix: "/a",
        allowPrivateNetwork: true,
      }).success,
    ).toBe(true);
    expect(checkScopeRequest.safeParse({ url: "u" }).success).toBe(true);
    expect(
      scopeDecisionBody.safeParse({
        allowed: true,
        reason: "granted",
        addresses: ["93.184.216.34"],
      }).success,
    ).toBe(true);
    expect(
      scopeDecisionBody.safeParse({
        allowed: false,
        reason: "no_matching_grant",
      }).success,
    ).toBe(true);
  });

  it.each([
    ["a grant with an extra field", scopeGrantBody, { ...grant, x: 1 }],
    [
      "a grant with a textual flag",
      scopeGrantBody,
      { ...grant, allowPrivateNetwork: "true" },
    ],
    ["a grant request without an origin", grantScopeRequest, {}],
    [
      "a grant request with a textual flag",
      grantScopeRequest,
      { origin: "o", allowPrivateNetwork: "yes" },
    ],
    [
      "a grant request with an extra field",
      grantScopeRequest,
      { origin: "o", wildcard: true },
    ],
    [
      "a check request with an extra field",
      checkScopeRequest,
      { url: "u", x: 1 },
    ],
    [
      "an allowed decision with a denial reason",
      scopeDecisionBody,
      { allowed: true, reason: "no_matching_grant", addresses: [] },
    ],
    [
      "an allowed decision without addresses",
      scopeDecisionBody,
      { allowed: true, reason: "granted" },
    ],
    [
      "a denied decision with the granted reason",
      scopeDecisionBody,
      { allowed: false, reason: "granted" },
    ],
    [
      "a denied decision with addresses",
      scopeDecisionBody,
      { allowed: false, reason: "invalid_url", addresses: [] },
    ],
    [
      "an unknown reason",
      scopeDecisionBody,
      { allowed: false, reason: "maybe" },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("daemon admin state contract", () => {
  const admin = { schemaVersion: 1, instanceId: "i", adminToken: "t" };

  it("accepts schema version 1", () => {
    expect(daemonAdminStateSchema.safeParse(admin).success).toBe(true);
  });

  it.each([
    ["another schema version", { ...admin, schemaVersion: 2 }],
    ["an empty token", { ...admin, adminToken: "" }],
    ["an extra field", { ...admin, token: "t" }],
  ])("rejects %s", (_description, value) => {
    expect(daemonAdminStateSchema.safeParse(value).success).toBe(false);
  });
});

describe("session contract", () => {
  const session = { id: "s", projectId: "p", state: "open" };
  const navigation = {
    url: "https://a.example/app",
    status: 200,
    redirected: false,
    blockedRequests: 0,
  };

  it("accepts the documented shapes", () => {
    expect(sessionBody.safeParse(session).success).toBe(true);
    expect(sessionListBody.safeParse({ sessions: [session] }).success).toBe(
      true,
    );
    expect(navigateRequest.safeParse({ url: "u" }).success).toBe(true);
    expect(navigationBody.safeParse(navigation).success).toBe(true);
    expect(
      navigationBody.safeParse({ ...navigation, status: null }).success,
    ).toBe(true);
  });

  it.each([
    ["a closed session", sessionBody, { ...session, state: "closed" }],
    ["a session with an extra field", sessionBody, { ...session, pid: 1 }],
    [
      "a navigate request with an extra field",
      navigateRequest,
      { url: "u", wait: 1 },
    ],
    [
      "a navigation with page content",
      navigationBody,
      { ...navigation, title: "t" },
    ],
    [
      "a negative count",
      navigationBody,
      { ...navigation, blockedRequests: -1 },
    ],
    ["a fractional status", navigationBody, { ...navigation, status: 200.5 }],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("snapshot contract", () => {
  const evidence = {
    id: "e",
    snapshotId: "s",
    projectId: "p",
    kind: "dom",
    mediaType: "text/html; charset=utf-8",
    byteSize: 10,
    sha256: "a".repeat(64),
  };
  const snapshot = {
    id: "s",
    projectId: "p",
    url: "https://a.example/app",
    viewport: { width: 1280, height: 800 },
    capturedAt: "2026-11-29T12:00:00.000Z",
    complete: true,
    limitations: ["frames_not_captured"],
    evidence: [evidence],
  };

  it("accepts the documented shapes", () => {
    expect(evidenceBody.safeParse(evidence).success).toBe(true);
    expect(snapshotBody.safeParse(snapshot).success).toBe(true);
    expect(snapshotListBody.safeParse({ snapshots: [snapshot] }).success).toBe(
      true,
    );
  });

  it.each([
    ["evidence of another kind", evidenceBody, { ...evidence, kind: "html" }],
    [
      "a digest in uppercase",
      evidenceBody,
      { ...evidence, sha256: "A".repeat(64) },
    ],
    ["a short digest", evidenceBody, { ...evidence, sha256: "a".repeat(63) }],
    ["evidence with content", evidenceBody, { ...evidence, content: "<p>" }],
    [
      "an unknown limitation",
      snapshotBody,
      { ...snapshot, limitations: ["maybe"] },
    ],
    [
      "a time that is not ISO 8601",
      snapshotBody,
      { ...snapshot, capturedAt: "today" },
    ],
    [
      "a zero viewport",
      snapshotBody,
      { ...snapshot, viewport: { width: 0, height: 800 } },
    ],
  ])("rejects %s", (_description, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});
