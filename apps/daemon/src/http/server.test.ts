import {
  type Project,
  ProjectId,
  type ProjectIdSource,
  type ProjectStore,
} from "@velltric/core";
import {
  SqliteProjectStore,
  StoredProjectIntegrityError,
} from "@velltric/infrastructure";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";

import { bodyLimit, buildServer } from "./server.js";

const token = "test-token-0123456789abcdefghijklmnopqrstuv";
const port = 43210;
const host = `127.0.0.1:${String(port)}`;
const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";

const openHandles: { close(): unknown }[] = [];

afterEach(async () => {
  for (const handle of openHandles.splice(0).reverse()) {
    await handle.close();
  }
});

function idsInOrder(...values: string[]): ProjectIdSource {
  const remaining = values.map((value) => ProjectId.from(value));

  return {
    nextProjectId(): ProjectId {
      const next = remaining.shift();

      if (next === undefined) {
        throw new Error("No identifier left.");
      }

      return next;
    },
  };
}

function serverWith(
  options: {
    projectStore?: ProjectStore;
    projectIdSource?: ProjectIdSource;
  } = {},
): FastifyInstance {
  let projectStore = options.projectStore;

  if (projectStore === undefined) {
    const store = SqliteProjectStore.open(":memory:");
    openHandles.push(store);
    projectStore = store;
  }

  const server = buildServer({
    projectStore,
    projectIdSource: options.projectIdSource ?? idsInOrder(firstId, secondId),
    token,
    instanceId: "instance-under-test",
    version: "0.0.0-test",
    boundPort: () => port,
  });
  openHandles.push(server);

  return server;
}

const authorized = { host, authorization: `Bearer ${token}` };

interface ErrorResponse {
  readonly error: { readonly code: string; readonly message: string };
}

function errorOf(body: string): ErrorResponse["error"] {
  return (JSON.parse(body) as ErrorResponse).error;
}

describe("health", () => {
  it("answers without authentication", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/health",
      headers: { host },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual({
      status: "ok",
      instanceId: "instance-under-test",
      version: "0.0.0-test",
    });
  });

  it.each([`localhost:${String(port)}`, host])(
    "accepts the Host %s",
    async (value) => {
      const response = await serverWith().inject({
        url: "/api/v1/health",
        headers: { host: value },
      });

      expect(response.statusCode).toBe(200);
    },
  );
});

describe("request checks", () => {
  it.each([
    ["another port", "127.0.0.1:1"],
    ["no port", "127.0.0.1"],
    ["another name", `evil.example:${String(port)}`],
    ["an IPv6 loopback", `[::1]:${String(port)}`],
  ])("refuses a Host header with %s", async (_description, value) => {
    const response = await serverWith().inject({
      url: "/api/v1/health",
      headers: { host: value },
    });

    expect(response.statusCode).toBe(403);
    expect(errorOf(response.body).code).toBe("forbidden");
  });

  it.each(["http://evil.example", `http://127.0.0.1:${String(port)}`, "null"])(
    "refuses any Origin header, including %s",
    async (origin) => {
      const response = await serverWith().inject({
        url: "/api/v1/projects",
        headers: { ...authorized, origin },
      });

      expect(response.statusCode).toBe(403);
    },
  );

  it("checks Host before the token", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/projects",
      headers: { host: "evil.example" },
    });

    expect(response.statusCode).toBe(403);
  });

  it.each([
    ["no Authorization header", {}],
    ["another scheme", { authorization: `Basic ${token}` }],
    ["a wrong token", { authorization: "Bearer wrong" }],
    [
      "a token of the same length",
      { authorization: `Bearer ${"x".repeat(token.length)}` },
    ],
  ])("answers 401 with %s", async (_description, headers) => {
    const response = await serverWith().inject({
      url: "/api/v1/projects",
      headers: { host, ...headers },
    });

    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(errorOf(response.body).code).toBe("unauthorized");
    expect(response.body).not.toContain(token);
  });
});

describe("projects", () => {
  it("creates, lists and reads projects", async () => {
    const server = serverWith();

    const created = await server.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authorized,
      payload: { name: "  Checkout redesign " },
    });
    const listed = await server.inject({
      url: "/api/v1/projects",
      headers: authorized,
    });
    const read = await server.inject({
      url: `/api/v1/projects/${firstId}`,
      headers: authorized,
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toStrictEqual({
      id: firstId,
      name: "Checkout redesign",
    });
    expect(listed.json()).toStrictEqual({
      projects: [{ id: firstId, name: "Checkout redesign" }],
    });
    expect(read.json()).toStrictEqual({
      id: firstId,
      name: "Checkout redesign",
    });
  });

  it("lists no project when none exists", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/projects",
      headers: authorized,
    });

    expect(response.json()).toStrictEqual({ projects: [] });
  });
});

describe("error mapping", () => {
  it.each([
    ["a missing name", {}, "invalid_request"],
    ["a name that is not text", { name: 42 }, "invalid_request"],
    ["an unexpected field", { name: "x", extra: true }, "invalid_request"],
    ["a blank name", { name: "   " }, "invalid_project_name"],
  ])("answers 400 for %s", async (_description, payload, code) => {
    const response = await serverWith().inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authorized,
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe(code);
  });

  it("answers 400 for malformed JSON", async () => {
    const response = await serverWith().inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: { ...authorized, "content-type": "application/json" },
      payload: '{"name":',
    });

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe("invalid_request");
  });

  it("answers 400 for an invalid project identifier", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/projects/NOT-A-UUID",
      headers: authorized,
    });

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe("invalid_project_id");
    expect(response.body).not.toContain("NOT-A-UUID");
  });

  it("answers 404 for a missing project", async () => {
    const response = await serverWith().inject({
      url: `/api/v1/projects/${secondId}`,
      headers: authorized,
    });

    expect(response.statusCode).toBe(404);
    expect(errorOf(response.body).code).toBe("project_not_found");
  });

  it("answers 409 for a duplicate identifier", async () => {
    const server = serverWith({
      projectIdSource: idsInOrder(firstId, firstId),
    });
    const create = () =>
      server.inject({
        method: "POST",
        url: "/api/v1/projects",
        headers: authorized,
        payload: { name: "Storefront" },
      });

    await create();
    const response = await create();

    expect(response.statusCode).toBe(409);
    expect(errorOf(response.body).code).toBe("project_already_exists");
  });

  it("answers 404 for an unknown route", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/unknown",
      headers: authorized,
    });

    expect(response.statusCode).toBe(404);
    expect(errorOf(response.body).code).toBe("not_found");
  });

  it("answers 413 for a body over the limit", async () => {
    const response = await serverWith().inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authorized,
      payload: { name: "x".repeat(bodyLimit) },
    });

    expect(response.statusCode).toBe(413);
    expect(errorOf(response.body).code).toBe("payload_too_large");
  });

  it("answers 415 for a body that is not JSON", async () => {
    const response = await serverWith().inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: { ...authorized, "content-type": "text/plain" },
      payload: "Storefront",
    });

    expect(response.statusCode).toBe(415);
    expect(errorOf(response.body).code).toBe("unsupported_media_type");
  });

  it.each<[string, Error]>([
    ["a stored project that is not valid", new StoredProjectIntegrityError()],
    [
      "an unexpected failure",
      new Error(`failure mentioning ${token} and /secret/path`),
    ],
  ])(
    "answers 500 with a constant message for %s",
    async (_description, failure) => {
      const failingStore: ProjectStore = {
        add: () => {
          throw failure;
        },
        findById: (): Project | undefined => {
          throw failure;
        },
        list: (): readonly Project[] => {
          throw failure;
        },
      };

      const response = await serverWith({ projectStore: failingStore }).inject({
        url: "/api/v1/projects",
        headers: authorized,
      });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toStrictEqual({
        error: {
          code: "internal_error",
          message: "An internal error occurred.",
        },
      });
    },
  );
});
