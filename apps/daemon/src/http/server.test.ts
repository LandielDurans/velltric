import {
  type ArtifactStore,
  type BlueprintV1,
  type BlueprintV2,
  type BlueprintV3,
  type BlueprintV4,
  type BlueprintV5,
  type BlueprintV6,
  type BlueprintV7,
  type BlueprintV8,
  type Browser,
  BrowserUnavailableError,
  CaptureTimeoutError,
  evidencePolicy,
  InvalidSectionError,
  type RawCapture,
  type HostResolver,
  type NavigationOutcome,
  SessionId,
  ScanJobs,
  SessionManager,
  type Project,
  ProjectId,
  type ProjectIdSource,
  type ProjectStore,
  SnapshotId,
} from "@velltric/core";
import {
  RandomUuidV7CaptureIdSource,
  RandomUuidV7JobIdSource,
  RandomUuidV7ReferenceIdSource,
  RandomUuidV7ScopeGrantIdSource,
  SqliteWorkspaceDatabase,
  StoredProjectIntegrityError,
  WhatwgUrlParser,
} from "@velltric/infrastructure";
import { createHash } from "node:crypto";
import { get } from "node:http";
import { connect } from "node:net";

import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";

import { JobEventBus } from "./job-event-bus.js";
import { acceptsMarkdown, bodyLimit, buildServer } from "./server.js";

const token = "test-token-0123456789abcdefghijklmnopqrstuv";
const adminToken = "admin-token-0123456789abcdefghijklmnopqrs";

/** Resolves names from a fixed table, without a network. */
const fakeDns: HostResolver = {
  resolve: (name) =>
    Promise.resolve(
      (
        {
          "app.example": ["93.184.216.34"],
          "intranet.example": ["10.0.0.5"],
        } as Record<string, string[] | undefined>
      )[name] ?? [],
    ),
};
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

/** What the scripted browser of the session routes answers. */
const browserScript: {
  outcome: (url: string) => NavigationOutcome;
  unavailable: boolean;
  calls: string[];
  onRevalidate: () => Promise<void>;
  capture: (url: string, section?: string) => Promise<RawCapture>;
} = {
  outcome: (url) => ({
    kind: "loaded",
    url,
    status: 200,
    redirects: [],
    blockedRequests: 1,
    // What the core keeps: the origin, never the "null" of a data URL.
    blockedOrigins: ["https://fonts.example", "null"],
  }),
  unavailable: false,
  calls: [],
  onRevalidate: () => Promise.resolve(),
  capture: (url) => Promise.resolve(rawCapture(url)),
};

/**
 * The browser's answer to a section: refused for `main >>`, not found for
 * `.gone`, and otherwise the page's paragraph, the first of two matches.
 */
function sectionCapture(url: string, section?: string): Promise<RawCapture> {
  const raw = rawCapture(url);
  if (section === "main >>") {
    return Promise.reject(new InvalidSectionError());
  }
  const element =
    raw.document.kind === "document" ? raw.document.children[0] : undefined;
  return Promise.resolve(
    section === undefined || section === ".gone" || element === undefined
      ? raw
      : {
          ...raw,
          section: {
            element,
            matches: 2,
            box: { x: 0, y: 900, width: 1280, height: 40 },
            ancestors: [],
          },
        },
  );
}

/** A page with a secret in its markup, as the browser would report it. */
function rawCapture(url: string): RawCapture {
  return {
    url,
    viewport: { width: 1280, height: 800 },
    document: {
      kind: "document",
      children: [
        {
          kind: "element",
          name: "P",
          attributes: [["onclick", "steal('page-secret')"]],
          children: [{ kind: "text", value: "Hello" }],
        },
      ],
    },
    styleSheets: [
      {
        sourceUrl: `${url}?k=css-secret`,
        text: "p{color:red}@media (max-width: 767.98px){p{color:blue}}",
      },
    ],
    pageSize: { width: 1280, height: 1600.5 },
    styles: [
      {
        name: "P",
        color: "rgb(255, 0, 0)",
        backgroundColor: "rgba(0, 0, 0, 0)",
        borderColor: "rgb(255, 0, 0)",
        fontFamily: "serif",
        fontSize: "16px",
        fontWeight: "400",
        lineHeight: "normal",
        box: { x: 8, y: 16.4, width: 1264, height: 18 },
        parent: -1,
        display: "flex",
        position: "static",
        flexDirection: "row",
        flexWrap: "nowrap",
        gridTemplateColumns: "none",
        gridTemplateRows: "none",
        rowGap: "normal",
        columnGap: "12px",
        justifyContent: "normal",
        alignItems: "normal",
        marginTop: "16px",
        marginRight: "0px",
        marginBottom: "16px",
        marginLeft: "0px",
        paddingTop: "0px",
        paddingRight: "0px",
        paddingBottom: "0px",
        paddingLeft: "0px",
        letterSpacing: "normal",
        borderTopWidth: "1px",
        borderRightWidth: "0px",
        borderBottomWidth: "0px",
        borderLeftWidth: "0px",
        borderTopLeftRadius: "4px",
        borderTopRightRadius: "4px",
        borderBottomRightRadius: "4px",
        borderBottomLeftRadius: "4px",
        boxShadow: "none",
        backgroundImage: "none",
        opacity: "1",
        visibility: "visible",
        colorScheme: "normal",
        transitionProperty: "all",
        transitionDuration: "0s",
        transitionTimingFunction: "ease",
        transitionDelay: "0s",
        animationName: "none",
        animationDuration: "0s",
        animationTimingFunction: "ease",
        animationDelay: "0s",
        animationIterationCount: "1",
        animationDirection: "normal",
        animationFillMode: "none",
        animationPlayState: "running",
        classes: "",
        ownText: true,
      },
    ],
    states: {
      targets: 0,
      focusable: 0,
      truncated: false,
      hover: { changed: [], revealed: [] },
      focus: { changed: [], revealed: [] },
    },
    running: { animations: [], truncated: false },
    network: {
      requests: [
        {
          url: `${url}?session=network-secret`,
          type: "Document",
          outcome: "finished",
          status: 200,
          protocol: "h2",
          mimeType: "text/html",
          bytes: 1200,
          redirect: false,
        },
      ],
      truncated: false,
    },
    accessibility: [
      { role: "button", name: null, level: null, element: "P", styled: 0 },
    ],
    screenshot: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    limitations: [],
  };
}

/** Artifacts in memory, under their real SHA-256. */
function memoryArtifacts(): ArtifactStore {
  const stored = new Map<string, Uint8Array>();
  return {
    publish: (bytes) => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      stored.set(sha256, bytes);
      return Promise.resolve({ sha256, byteSize: bytes.length });
    },
    read: (sha256) => {
      const bytes = stored.get(sha256);
      return bytes === undefined
        ? Promise.reject(new Error("missing"))
        : Promise.resolve(bytes);
    },
    release: (sha256s, isReferenced) => {
      for (const sha256 of sha256s) {
        if (!isReferenced(sha256)) {
          stored.delete(sha256);
        }
      }
      return Promise.resolve();
    },
    sweep: () => Promise.resolve(0),
    usage: () =>
      Promise.resolve({
        files: stored.size,
        bytes: [...stored.values()].reduce(
          (total, bytes) => total + bytes.length,
          0,
        ),
      }),
  };
}

afterEach(() => {
  browserScript.outcome = (url) => ({
    kind: "loaded",
    url,
    status: 200,
    redirects: [],
    blockedRequests: 1,
    // What the core keeps: the origin, never the "null" of a data URL.
    blockedOrigins: ["https://fonts.example", "null"],
  });
  browserScript.unavailable = false;
  browserScript.calls = [];
  browserScript.onRevalidate = () => Promise.resolve();
  browserScript.capture = (url) => Promise.resolve(rawCapture(url));
});

const scriptedBrowser: Browser = {
  open: () => {
    if (browserScript.unavailable) {
      return Promise.reject(
        new BrowserUnavailableError("No browser is installed for Velltric."),
      );
    }
    let current = "about:blank";
    let size = { width: 1280, height: 800 };
    return Promise.resolve({
      capture: async (section) => ({
        ...(await browserScript.capture(current, section)),
        viewport: size,
      }),
      resize: (viewport) => {
        size = { ...viewport };
        browserScript.calls.push(`resize ${String(viewport.width)}`);
        return Promise.resolve();
      },
      url: () => current,
      navigate: (url) => {
        current = url;
        browserScript.calls.push(`navigate ${url}`);
        return Promise.resolve(browserScript.outcome(url));
      },
      clear: () => Promise.resolve(),
      revalidate: async () => {
        await browserScript.onRevalidate();
        browserScript.calls.push("revalidate");
      },
      close: () => {
        browserScript.calls.push("close");
        return Promise.resolve();
      },
    });
  },
};

let sessionCounter = 0;

function sessionManagerFor(
  database: SqliteWorkspaceDatabase,
  artifactStore: ArtifactStore,
): SessionManager {
  return new SessionManager({
    artifactStore,
    snapshotStore: database.snapshots,
    captureIdSource: new RandomUuidV7CaptureIdSource(),
    referenceStore: database.references,
    producer: { name: "velltric", version: "0.0.0-test" },
    projectStore: database.projects,
    scopeGrantStore: database.scopeGrants,
    urlParser: new WhatwgUrlParser(),
    hostResolver: fakeDns,
    browser: scriptedBrowser,
    clock: { now: () => 0 },
    sessionIdSource: {
      nextSessionId: () => {
        sessionCounter += 1;
        return SessionId.from(
          `01890000-0000-7000-9000-${String(sessionCounter).padStart(12, "0")}`,
        );
      },
    },
  });
}

/** The session manager and the scan jobs that drive it, with real timers. */
function managersFor(
  database: SqliteWorkspaceDatabase,
  artifactStore: ArtifactStore,
): {
  sessionManager: SessionManager;
  scanJobs: ScanJobs;
  jobEventBus: JobEventBus;
  keepAliveInterval: number;
} {
  const sessionManager = sessionManagerFor(database, artifactStore);
  const jobEventBus = new JobEventBus(2);
  const scanJobs = new ScanJobs({
    projectStore: database.projects,
    scopeGrantStore: database.scopeGrants,
    urlParser: new WhatwgUrlParser(),
    hostResolver: fakeDns,
    jobStore: database.jobs,
    jobIdSource: new RandomUuidV7JobIdSource(),
    clock: { now: () => Date.now() },
    timer: {
      start: (milliseconds, callback) => {
        const handle = setTimeout(callback, milliseconds);
        return {
          cancel: () => {
            clearTimeout(handle);
          },
        };
      },
    },
    sessions: sessionManager,
    jobEvents: jobEventBus,
  });
  openHandles.push({
    close: () => {
      jobEventBus.closeAll();
      scanJobs.stop();
    },
  });
  return { sessionManager, scanJobs, jobEventBus, keepAliveInterval: 50 };
}

function serverWith(
  options: {
    projectStore?: ProjectStore;
    projectIdSource?: ProjectIdSource;
    database?: SqliteWorkspaceDatabase;
  } = {},
): FastifyInstance {
  const database = options.database ?? SqliteWorkspaceDatabase.open(":memory:");
  const artifacts = memoryArtifacts();
  openHandles.push(database);

  const server = buildServer({
    projectStore: options.projectStore ?? database.projects,
    projectIdSource: options.projectIdSource ?? idsInOrder(firstId, secondId),
    referenceStore: database.references,
    referenceIdSource: new RandomUuidV7ReferenceIdSource(),
    urlParser: new WhatwgUrlParser(),
    scopeGrantStore: database.scopeGrants,
    scopeGrantIdSource: new RandomUuidV7ScopeGrantIdSource(),
    hostResolver: fakeDns,
    ...managersFor(database, artifacts),
    snapshotStore: database.snapshots,
    artifactStore: artifacts,
    token,
    adminToken,
    instanceId: "instance-under-test",
    version: "0.0.0-test",
    schemaVersion: 6,
    projectEraser: { eraseProject: (id) => database.eraseProject(id) },
    databaseBytes: () => Promise.resolve(4096),
    boundPort: () => port,
  });
  openHandles.push(server);

  return server;
}

const authorized = { host, authorization: `Bearer ${token}` };
const asAdmin = { host, authorization: `Bearer ${adminToken}` };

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

describe("service status", () => {
  it("answers what the service can do and its limits, to a token holder only", async () => {
    const server = serverWith();

    const status = await server.inject({
      url: "/api/v1/service/status",
      headers: authorized,
    });
    const anonymous = await server.inject({
      url: "/api/v1/service/status",
      headers: { host },
    });
    const asPerson = await server.inject({
      url: "/api/v1/service/status",
      headers: asAdmin,
    });

    expect(status.statusCode).toBe(200);
    expect(status.json()).toStrictEqual({
      status: "ok",
      instanceId: "instance-under-test",
      version: "0.0.0-test",
      schemaVersion: 6,
      capabilities: {
        scanProfiles: ["quick", "deep", "custom"],
        profileViewports: {
          quick: ["desktop"],
          deep: ["mobile", "tablet", "desktop"],
        },
        evidenceKinds: ["screenshot", "dom", "css"],
        blueprintSchemaVersions: [1, 2, 3, 4, 5, 6, 7, 8, 9],
        viewports: ["mobile", "tablet", "desktop"],
        events: true,
      },
      limits: {
        openSessions: 4,
        sessionIdleSeconds: 900,
        runningJobs: 2,
        waitingJobs: 20,
        jobSeconds: 120,
        viewportsPerScan: 3,
        customViewport: {
          minWidth: 320,
          maxWidth: 3840,
          minHeight: 320,
          maxHeight: 2160,
        },
        screenshotBytes: 20 * 1024 * 1024,
        domBytes: 10 * 1024 * 1024,
        cssBytes: 10 * 1024 * 1024,
        blueprintBytes: 256 * 1024,
      },
      usage: {
        projects: 0,
        snapshots: 0,
        artifactFiles: 0,
        artifactBytes: 0,
        databaseBytes: 4096,
      },
    });
    expect(status.body).not.toContain(token);
    expect(status.body).not.toContain(adminToken);
    expect(anonymous.statusCode).toBe(401);
    // Like every protected route, it also takes the admin token.
    expect(asPerson.json()).toStrictEqual(status.json());
  });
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

describe("failures detected before routing", () => {
  it.each([
    [37, 400, "invalid_project_id"],
    [100, 400, "invalid_project_id"],
    [101, 414, "uri_too_long"],
    [500, 414, "uri_too_long"],
  ])(
    "answers a project identifier of %i characters with %i %s",
    async (length, status, code) => {
      const id = "a".repeat(length);

      const response = await serverWith().inject({
        url: `/api/v1/projects/${id}`,
        headers: authorized,
      });

      expect(response.statusCode).toBe(status);
      expect(errorOf(response.body).code).toBe(code);
      expect(response.body).not.toContain(id);
    },
  );

  it("refuses an overlong identifier from a foreign Host with 403", async () => {
    const response = await serverWith().inject({
      url: `/api/v1/projects/${"a".repeat(500)}`,
      headers: { host: "evil.example" },
    });

    expect(response.statusCode).toBe(403);
  });

  it("refuses a malformed URL from a foreign Host with 403", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/projects/%E0%A4%A",
      headers: { host: "evil.example", origin: "http://evil.example" },
    });

    expect(response.statusCode).toBe(403);
    expect(errorOf(response.body).code).toBe("forbidden");
  });

  it("answers a malformed URL with the single error body and no echo", async () => {
    const response = await serverWith().inject({
      url: "/api/v1/projects/%E0%A4%A",
      headers: authorized,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toStrictEqual({
      error: { code: "invalid_request", message: "The request is not valid." },
    });
  });

  it("refuses every request while the bound port is unknown", async () => {
    const database = SqliteWorkspaceDatabase.open(":memory:");
    const artifacts = memoryArtifacts();
    openHandles.push(database);
    const server = buildServer({
      projectStore: database.projects,
      referenceStore: database.references,
      referenceIdSource: new RandomUuidV7ReferenceIdSource(),
      urlParser: new WhatwgUrlParser(),
      projectIdSource: idsInOrder(firstId),
      scopeGrantStore: database.scopeGrants,
      scopeGrantIdSource: new RandomUuidV7ScopeGrantIdSource(),
      hostResolver: fakeDns,
      ...managersFor(database, artifacts),
      snapshotStore: database.snapshots,
      artifactStore: artifacts,
      token,
      adminToken,
      instanceId: "instance-under-test",
      version: "0.0.0-test",
      schemaVersion: 6,
      projectEraser: { eraseProject: (id) => database.eraseProject(id) },
      databaseBytes: () => Promise.resolve(4096),
      boundPort: () => undefined,
    });
    openHandles.push(server);

    const response = await server.inject({
      url: "/api/v1/health",
      headers: { host },
    });

    expect(response.statusCode).toBe(403);
  });

  it.each([
    [
      "an unparseable request",
      "NOT HTTP\r\n\r\n",
      400,
      "Bad Request",
      "invalid_request",
    ],
    [
      "oversized headers",
      `GET /api/v1/health HTTP/1.1\r\nHost: x\r\nX-Big: ${"a".repeat(20_000)}\r\n\r\n`,
      431,
      "Request Header Fields Too Large",
      "headers_too_large",
    ],
  ])(
    "answers %s on the socket with the single error body",
    async (_description, request, status, reason, code) => {
      const server = serverWith();
      await server.listen({ host: "127.0.0.1", port: 0 });
      const address = server.server.address();
      const boundTo =
        typeof address === "object" && address !== null ? address.port : 0;

      const raw = await new Promise<string>((resolve, reject) => {
        const socket = connect(boundTo, "127.0.0.1", () => {
          socket.write(request);
        });
        let received = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => {
          received += chunk;
        });
        socket.on("end", () => {
          resolve(received);
        });
        socket.on("error", reject);
      });

      const [head = "", body = ""] = raw.split("\r\n\r\n");
      expect(head.split("\r\n")[0]).toBe(
        `HTTP/1.1 ${String(status)} ${reason}`,
      );
      expect(errorOf(body).code).toBe(code);
    },
  );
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

describe("references", () => {
  async function withProject(): Promise<{
    server: FastifyInstance;
    projectId: string;
  }> {
    const server = serverWith();
    const created = await server.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authorized,
      payload: { name: "Checkout" },
    });
    return { server, projectId: created.json<{ id: string }>().id };
  }

  const add = (server: FastifyInstance, projectId: string, payload: unknown) =>
    server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/references`,
      headers: authorized,
      payload: payload as Record<string, unknown>,
    });

  it("registers references with a normalized URL and lists them", async () => {
    const { server, projectId } = await withProject();

    const primary = await add(server, projectId, {
      url: "HTTPS://App.Example.com:443/home",
      role: "primary",
    });
    const complementary = await add(server, projectId, {
      url: "http://docs.example.com/",
      role: "complementary",
    });
    const listed = await server.inject({
      url: `/api/v1/projects/${projectId}/references`,
      headers: authorized,
    });

    expect(primary.statusCode).toBe(201);
    expect(primary.json()).toMatchObject({
      projectId,
      role: "primary",
      url: "https://app.example.com/home",
    });
    expect(complementary.statusCode).toBe(201);
    const references = listed.json<{ references: { url: string }[] }>()
      .references;
    expect(
      references.map((reference) => reference.url).toSorted(),
    ).toStrictEqual([
      "http://docs.example.com/",
      "https://app.example.com/home",
    ]);
  });

  it("answers 409 for a second primary reference", async () => {
    const { server, projectId } = await withProject();
    await add(server, projectId, {
      url: "https://a.example/",
      role: "primary",
    });

    const response = await add(server, projectId, {
      url: "https://b.example/",
      role: "primary",
    });

    expect(response.statusCode).toBe(409);
    expect(errorOf(response.body).code).toBe("primary_reference_exists");
  });

  it.each([
    ["a query string", "https://a.example/?token=secret-value"],
    ["credentials", "https://user:secret-value@a.example/"],
    ["a fragment", "https://a.example/#secret-value"],
    ["another scheme", "ftp://a.example/secret-value"],
    ["text that is not a URL", "secret-value"],
  ])(
    "answers 400 invalid_reference_url for %s without echoing it",
    async (_d, url) => {
      const { server, projectId } = await withProject();

      const response = await add(server, projectId, {
        url,
        role: "complementary",
      });

      expect(response.statusCode).toBe(400);
      expect(errorOf(response.body).code).toBe("invalid_reference_url");
      expect(response.body).not.toContain("secret-value");
    },
  );

  it.each([
    ["a missing role", { url: "https://a.example/" }],
    ["an unknown role", { url: "https://a.example/", role: "secondary" }],
    [
      "an extra field",
      { url: "https://a.example/", role: "primary", scope: "all" },
    ],
  ])("answers 400 invalid_request for %s", async (_d, payload) => {
    const { server, projectId } = await withProject();

    const response = await add(server, projectId, payload);

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe("invalid_request");
  });

  it("answers 404 for references of a missing project", async () => {
    const server = serverWith();

    const added = await add(server, secondId, {
      url: "https://a.example/",
      role: "primary",
    });
    const listed = await server.inject({
      url: `/api/v1/projects/${secondId}/references`,
      headers: authorized,
    });

    expect(added.statusCode).toBe(404);
    expect(errorOf(added.body).code).toBe("project_not_found");
    expect(listed.statusCode).toBe(404);
  });

  it("keeps the references of each project apart", async () => {
    const server = serverWith();
    const create = async (name: string) =>
      (
        await server.inject({
          method: "POST",
          url: "/api/v1/projects",
          headers: authorized,
          payload: { name },
        })
      ).json<{ id: string }>().id;
    const first = await create("First");
    const second = await create("Second");
    await add(server, first, {
      url: "https://first.example/",
      role: "primary",
    });

    const listed = await server.inject({
      url: `/api/v1/projects/${second}/references`,
      headers: authorized,
    });

    expect(listed.json()).toStrictEqual({ references: [] });
  });

  it("requires the token", async () => {
    const { server, projectId } = await withProject();

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/references`,
      headers: { host },
      payload: { url: "https://a.example/", role: "primary" },
    });

    expect(response.statusCode).toBe(401);
  });
});

describe("scope", () => {
  async function withProject(): Promise<{
    server: FastifyInstance;
    projectId: string;
  }> {
    const server = serverWith();
    const created = await server.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authorized,
      payload: { name: "Checkout" },
    });
    return { server, projectId: created.json<{ id: string }>().id };
  }

  const grant = (
    server: FastifyInstance,
    projectId: string,
    payload: unknown,
    headers: Record<string, string> = asAdmin,
  ) =>
    server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/scope/grants`,
      headers,
      payload: payload as Record<string, unknown>,
    });

  const check = (
    server: FastifyInstance,
    projectId: string,
    url: string,
    headers: Record<string, string> = authorized,
  ) =>
    server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/scope/check`,
      headers,
      payload: { url },
    });

  const list = (
    server: FastifyInstance,
    projectId: string,
    headers: Record<string, string> = authorized,
  ) =>
    server.inject({
      url: `/api/v1/projects/${projectId}/scope/grants`,
      headers,
    });

  const revoke = (
    server: FastifyInstance,
    projectId: string,
    grantId: string,
    headers: Record<string, string> = asAdmin,
  ) =>
    server.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}/scope/grants/${grantId}`,
      headers,
    });

  it("grants a normalized origin with the admin token and lists it with either token", async () => {
    const { server, projectId } = await withProject();

    const created = await grant(server, projectId, {
      origin: "HTTPS://App.Example:443",
      pathPrefix: "/app/",
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      projectId,
      origin: "https://app.example",
      pathPrefix: "/app",
      allowPrivateNetwork: false,
    });
    for (const headers of [authorized, asAdmin]) {
      const listed = await list(server, projectId, headers);
      expect(listed.statusCode).toBe(200);
      expect(listed.json()).toStrictEqual({ grants: [created.json()] });
    }
  });

  it("refuses to grant or revoke with the ordinary token", async () => {
    const { server, projectId } = await withProject();
    const created = await grant(server, projectId, {
      origin: "https://app.example",
    });
    const grantId = created.json<{ id: string }>().id;

    const refusedGrant = await grant(
      server,
      projectId,
      { origin: "https://app.example", pathPrefix: "/other" },
      authorized,
    );
    const refusedRevoke = await revoke(server, projectId, grantId, authorized);

    for (const response of [refusedGrant, refusedRevoke]) {
      expect(response.statusCode).toBe(403);
      expect(errorOf(response.body).code).toBe("admin_token_required");
    }
    expect((await list(server, projectId)).json()).toStrictEqual({
      grants: [created.json()],
    });
  });

  it.each([
    ["no token", { host }],
    ["a wrong token", { host, authorization: "Bearer wrong" }],
  ])("answers 401 to scope routes with %s", async (_description, headers) => {
    const { server, projectId } = await withProject();

    const responses = [
      await grant(
        server,
        projectId,
        { origin: "https://app.example" },
        headers,
      ),
      await list(server, projectId, headers),
      await check(server, projectId, "https://app.example/", headers),
    ];

    expect(responses.map((response) => response.statusCode)).toStrictEqual([
      401, 401, 401,
    ]);
  });

  it("checks URLs with either token and returns the checked addresses", async () => {
    const { server, projectId } = await withProject();
    await grant(server, projectId, {
      origin: "https://app.example",
      pathPrefix: "/app",
    });

    const allowed = await check(
      server,
      projectId,
      "https://app.example/app/x?q=1",
    );
    const asAdminToo = await check(
      server,
      projectId,
      "https://app.example/app",
      asAdmin,
    );

    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toStrictEqual({
      allowed: true,
      reason: "granted",
      addresses: ["93.184.216.34"],
    });
    expect(asAdminToo.json<{ allowed: boolean }>().allowed).toBe(true);
  });

  it.each([
    ["https://app.example/apples", "no_matching_grant"],
    ["http://app.example/app", "no_matching_grant"],
    ["https://app.example./app", "trailing_dot_host"],
    ["http://169.254.169.254/latest", "always_denied_destination"],
    ["not a url", "invalid_url"],
  ])("denies %s as %s", async (url, reason) => {
    const { server, projectId } = await withProject();
    await grant(server, projectId, {
      origin: "https://app.example",
      pathPrefix: "/app",
    });

    const response = await check(server, projectId, url);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual({ allowed: false, reason });
  });

  it.each([
    [{ origin: "http://169.254.169.254" }, "always_denied_destination"],
    [{ origin: "http://127.0.0.1:3000" }, "private_network_not_allowed"],
    [{ origin: "https://intranet.example" }, "private_network_not_allowed"],
    [{ origin: "https://nowhere.example" }, "unresolvable_host"],
    [{ origin: "https://app.example/path-secret" }, "invalid_scope_origin"],
    [
      { origin: "https://app.example", pathPrefix: "/a/../b" },
      "invalid_scope_path_prefix",
    ],
    [
      { origin: "https://app.example", allowPrivateNetwork: "yes" },
      "invalid_request",
    ],
    [{ origin: "https://app.example", wildcard: true }, "invalid_request"],
  ])("refuses the grant %j with 400 %s", async (payload, code) => {
    const { server, projectId } = await withProject();

    const response = await grant(server, projectId, payload);

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe(code);
    expect(response.body).not.toContain("secret");
    expect(response.body).not.toContain("169.254");
    expect((await list(server, projectId)).json()).toStrictEqual({
      grants: [],
    });
  });

  it.each([
    ["http://0x7f.1:3000/", true],
    ["http://2130706433:3000/x", true],
    ["http://127.1:3000/", true],
    ["http://127.0.0.1.:3000/", true],
    ["http://[::ffff:127.0.0.1]:3000/", false],
  ])(
    "decides other notations of a granted loopback literal as the parser normalizes them: %s",
    async (url, allowed) => {
      const { server, projectId } = await withProject();
      await grant(server, projectId, {
        origin: "http://127.0.0.1:3000",
        allowPrivateNetwork: true,
      });

      const decision = (await check(server, projectId, url)).json<{
        allowed: boolean;
        addresses?: string[];
      }>();

      expect(decision.allowed).toBe(allowed);
      if (allowed) {
        expect(decision.addresses).toStrictEqual(["127.0.0.1"]);
      }
    },
  );

  it.each([
    "http://[::ffff:169.254.169.254]/",
    "http://169.254.169.254./",
    "http://0xa9fea9fe/",
    "http://[::ffff:0:a9fe:a9fe]/",
  ])("denies the metadata address written as %s", async (url) => {
    const { server, projectId } = await withProject();

    expect((await check(server, projectId, url)).json()).toStrictEqual({
      allowed: false,
      reason: "always_denied_destination",
    });
  });

  it.each([
    "https://app.example/app/..;/admin",
    "https://app.example/app/..%2fadmin",
    "https://app.example/app/%2E%2E%2Fadmin",
    "https://app.example/app/..%5cadmin",
    "https://app.example/app/%2e%2e/admin",
    "https://app.example/app\\..\\admin",
  ])("keeps %s outside the prefix /app", async (url) => {
    const { server, projectId } = await withProject();
    await grant(server, projectId, {
      origin: "https://app.example",
      pathPrefix: "/app",
    });

    expect((await check(server, projectId, url)).json()).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
  });

  it.each([
    "https://app.example/x/..",
    "  https://app.example",
    "http://127.0.0.1./",
    "https://app.example\\",
  ])("refuses the grant text %j", async (origin) => {
    const { server, projectId } = await withProject();

    const response = await grant(server, projectId, {
      origin,
      allowPrivateNetwork: true,
    });

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe("invalid_scope_origin");
  });

  it("grants private destinations with allowPrivateNetwork", async () => {
    const { server, projectId } = await withProject();

    const response = await grant(server, projectId, {
      origin: "http://localhost:5173",
      allowPrivateNetwork: true,
    });

    expect(response.statusCode).toBe(201);
    expect(
      (await check(server, projectId, "http://localhost:5173/")).json(),
    ).toStrictEqual({
      allowed: true,
      reason: "granted",
      addresses: ["127.0.0.1", "::1"],
    });
  });

  it("answers 409 for an identical grant", async () => {
    const { server, projectId } = await withProject();
    await grant(server, projectId, { origin: "https://app.example" });

    const response = await grant(server, projectId, {
      origin: "https://app.example/",
      pathPrefix: "/",
    });

    expect(response.statusCode).toBe(409);
    expect(errorOf(response.body).code).toBe("scope_grant_exists");
  });

  it("revokes a grant, after which the URL is denied", async () => {
    const { server, projectId } = await withProject();
    const created = await grant(server, projectId, {
      origin: "https://app.example",
    });
    const grantId = created.json<{ id: string }>().id;

    const revoked = await revoke(server, projectId, grantId);
    const again = await revoke(server, projectId, grantId);

    expect(revoked.statusCode).toBe(204);
    expect(revoked.body).toBe("");
    expect(again.statusCode).toBe(404);
    expect(errorOf(again.body).code).toBe("scope_grant_not_found");
    expect(
      (await check(server, projectId, "https://app.example/")).json(),
    ).toStrictEqual({ allowed: false, reason: "no_matching_grant" });
  });

  it("keeps grants of each project apart", async () => {
    const { server, projectId } = await withProject();
    const other = (
      await server.inject({
        method: "POST",
        url: "/api/v1/projects",
        headers: authorized,
        payload: { name: "Other" },
      })
    ).json<{ id: string }>().id;
    const created = await grant(server, projectId, {
      origin: "https://app.example",
    });

    expect(
      (await check(server, other, "https://app.example/")).json(),
    ).toStrictEqual({
      allowed: false,
      reason: "no_matching_grant",
    });
    expect(
      (await revoke(server, other, created.json<{ id: string }>().id))
        .statusCode,
    ).toBe(404);
    expect(
      (await list(server, projectId)).json<{ grants: unknown[] }>().grants,
    ).toHaveLength(1);
  });

  it("answers 400 for an invalid grant identifier and 404 for a missing project", async () => {
    const { server, projectId } = await withProject();

    const invalid = await revoke(server, projectId, "not-a-grant-id");
    const missing = await check(server, secondId, "https://app.example/");

    expect(invalid.statusCode).toBe(400);
    expect(errorOf(invalid.body).code).toBe("invalid_scope_grant_id");
    expect(missing.statusCode).toBe(404);
    expect(errorOf(missing.body).code).toBe("project_not_found");
  });
});

describe("sessions", () => {
  async function withGrantedProject(): Promise<{
    server: FastifyInstance;
    projectId: string;
  }> {
    const server = serverWith();
    const created = await server.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: authorized,
      payload: { name: "Checkout" },
    });
    const projectId = created.json<{ id: string }>().id;
    await server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/scope/grants`,
      headers: asAdmin,
      payload: { origin: "https://app.example", pathPrefix: "/app" },
    });
    return { server, projectId };
  }

  const open = (server: FastifyInstance, projectId: string) =>
    server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/sessions`,
      headers: authorized,
    });

  const navigate = (server: FastifyInstance, sessionId: string, url: string) =>
    server.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/navigate`,
      headers: authorized,
      payload: { url },
    });

  it("opens, lists, navigates and closes a session with the ordinary token", async () => {
    const { server, projectId } = await withGrantedProject();

    const opened = await open(server, projectId);
    const session = opened.json<{ id: string }>();
    const listed = await server.inject({
      url: `/api/v1/projects/${projectId}/sessions`,
      headers: authorized,
    });
    const navigated = await navigate(
      server,
      session.id,
      "https://app.example/app/x?token=secret",
    );
    const closed = await server.inject({
      method: "DELETE",
      url: `/api/v1/sessions/${session.id}`,
      headers: authorized,
    });

    expect(opened.statusCode).toBe(201);
    expect(opened.json()).toStrictEqual({
      id: session.id,
      projectId,
      state: "open",
    });
    expect(listed.json()).toStrictEqual({ sessions: [opened.json()] });
    expect(navigated.statusCode).toBe(200);
    expect(navigated.json()).toStrictEqual({
      url: "https://app.example/app/x",
      status: 200,
      redirected: false,
      blockedRequests: 1,
      blockedOrigins: ["https://fonts.example"],
    });
    expect(closed.statusCode).toBe(204);
    expect(browserScript.calls.at(-1)).toBe("close");
  });

  it("answers 422 with the reason for a URL outside the scope, without echoing it", async () => {
    const { server, projectId } = await withGrantedProject();
    const session = (await open(server, projectId)).json<{ id: string }>();

    const response = await navigate(
      server,
      session.id,
      "https://app.example/admin-secret-path",
    );

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      error: {
        code: "navigation_blocked",
        details: { reason: "no_matching_grant" },
      },
    });
    expect(response.body).not.toContain("admin-secret-path");
    expect(browserScript.calls).toStrictEqual([]);
  });

  it("answers 502 when the page cannot be loaded", async () => {
    const { server, projectId } = await withGrantedProject();
    const session = (await open(server, projectId)).json<{ id: string }>();
    browserScript.outcome = () => ({ kind: "failed", blockedRequests: 0 });

    const response = await navigate(
      server,
      session.id,
      "https://app.example/app",
    );

    expect(response.statusCode).toBe(502);
    expect(errorOf(response.body).code).toBe("navigation_failed");
  });

  it("answers 503 when no browser is installed", async () => {
    const { server, projectId } = await withGrantedProject();
    browserScript.unavailable = true;

    const response = await open(server, projectId);

    expect(response.statusCode).toBe(503);
    expect(errorOf(response.body).code).toBe("browser_unavailable");
  });

  it("makes the project's open sessions revalidate their connections when a grant is revoked", async () => {
    const { server, projectId } = await withGrantedProject();
    await open(server, projectId);
    const grantId = (
      await server.inject({
        url: `/api/v1/projects/${projectId}/scope/grants`,
        headers: authorized,
      })
    ).json<{ grants: { id: string }[] }>().grants[0]?.id;

    // The sessions must see the grant already gone, and the route must wait
    // for them before answering.
    let grantsSeen: number | undefined;
    browserScript.onRevalidate = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      grantsSeen = (
        await server.inject({
          url: `/api/v1/projects/${projectId}/scope/grants`,
          headers: authorized,
        })
      ).json<{ grants: unknown[] }>().grants.length;
    };

    const revoked = await server.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}/scope/grants/${grantId ?? ""}`,
      headers: asAdmin,
    });

    expect(revoked.statusCode).toBe(204);
    expect(grantsSeen).toBe(0);
    expect(browserScript.calls).toStrictEqual(["revalidate"]);
  });

  it("answers 409 beyond the session limit", async () => {
    const { server, projectId } = await withGrantedProject();
    for (let index = 0; index < 4; index += 1) {
      expect((await open(server, projectId)).statusCode).toBe(201);
    }

    const response = await open(server, projectId);

    expect(response.statusCode).toBe(409);
    expect(errorOf(response.body).code).toBe("session_limit_reached");
  });

  it("answers 404 for unknown sessions and projects, and 400 for invalid identifiers", async () => {
    const { server } = await withGrantedProject();
    const unknown = "01890000-0000-7000-9000-0000000000ff";

    const responses = [
      await navigate(server, unknown, "https://app.example/app"),
      await server.inject({
        method: "DELETE",
        url: `/api/v1/sessions/${unknown}`,
        headers: authorized,
      }),
      await open(server, secondId),
      await navigate(server, "not-a-session", "https://app.example/app"),
    ];

    expect(
      responses.map((response) => [
        response.statusCode,
        errorOf(response.body).code,
      ]),
    ).toStrictEqual([
      [404, "session_not_found"],
      [404, "session_not_found"],
      [404, "project_not_found"],
      [400, "invalid_session_id"],
    ]);
  });

  it("requires a token and a valid navigate body", async () => {
    const { server, projectId } = await withGrantedProject();
    const session = (await open(server, projectId)).json<{ id: string }>();

    const unauthenticated = await server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/sessions`,
      headers: { host },
    });
    const invalid = await server.inject({
      method: "POST",
      url: `/api/v1/sessions/${session.id}/navigate`,
      headers: authorized,
      payload: { url: "https://app.example/app", wait: true },
    });

    expect(unauthenticated.statusCode).toBe(401);
    expect(invalid.statusCode).toBe(400);
    expect(errorOf(invalid.body).code).toBe("invalid_request");
  });
});

describe("captures and evidence", () => {
  async function opened(database?: SqliteWorkspaceDatabase): Promise<{
    server: FastifyInstance;
    projectId: string;
    sessionId: string;
  }> {
    const server = serverWith(database === undefined ? {} : { database });
    const projectId = (
      await server.inject({
        method: "POST",
        url: "/api/v1/projects",
        headers: authorized,
        payload: { name: "Checkout" },
      })
    ).json<{ id: string }>().id;
    await server.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/scope/grants`,
      headers: asAdmin,
      payload: { origin: "https://app.example", pathPrefix: "/app" },
    });
    const sessionId = (
      await server.inject({
        method: "POST",
        url: `/api/v1/projects/${projectId}/sessions`,
        headers: authorized,
      })
    ).json<{ id: string }>().id;
    await server.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/navigate`,
      headers: authorized,
      payload: { url: "https://app.example/app/home?token=query-secret" },
    });
    return { server, projectId, sessionId };
  }

  const capture = (server: FastifyInstance, sessionId: string) =>
    server.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/capture`,
      headers: authorized,
    });

  interface SnapshotJson {
    id: string;
    evidence: { id: string; kind: string; sha256: string; byteSize: number }[];
  }

  it("captures a snapshot and serves it, its list, its evidence and the evidence content", async () => {
    const { server, projectId, sessionId } = await opened();

    const captured = await capture(server, sessionId);
    const snapshot = captured.json<SnapshotJson>();
    const listed = await server.inject({
      url: `/api/v1/projects/${projectId}/snapshots`,
      headers: authorized,
    });
    const got = await server.inject({
      url: `/api/v1/snapshots/${snapshot.id}`,
      headers: authorized,
    });
    const dom = snapshot.evidence.find((item) => item.kind === "dom");
    const metadata = await server.inject({
      url: `/api/v1/evidence/${dom?.id ?? ""}`,
      headers: authorized,
    });
    const content = await server.inject({
      url: `/api/v1/evidence/${dom?.id ?? ""}/content`,
      headers: authorized,
    });

    expect(captured.statusCode).toBe(201);
    expect(captured.json()).toMatchObject({
      projectId,
      url: "https://app.example/app/home",
      viewport: { width: 1280, height: 800 },
      capturedAt: "1970-01-01T00:00:00.000Z",
      complete: true,
      limitations: [],
    });
    expect(snapshot.evidence.map((item) => item.kind)).toStrictEqual([
      "screenshot",
      "dom",
      "css",
    ]);
    // A snapshot, as listed and read, is the capture without its blueprint.
    const { blueprintId, ...stored } = captured.json<{ blueprintId: string }>();
    expect(blueprintId).toMatch(/^[0-9a-f-]{36}$/);
    expect(listed.json()).toStrictEqual({ snapshots: [stored] });
    expect(got.json()).toStrictEqual(stored);
    expect(metadata.json()).toMatchObject({
      id: dom?.id,
      snapshotId: snapshot.id,
      kind: "dom",
      mediaType: "text/html; charset=utf-8",
    });
    expect(content.statusCode).toBe(200);
    expect(content.body).toBe(`${evidencePolicy}<p>Hello</p>`);
    expect(content.headers).toMatchObject({
      "content-type": "text/html; charset=utf-8",
      "content-disposition": `attachment; filename="${dom?.id ?? ""}.html"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "no-store",
    });
    expect(captured.body + content.body).not.toContain("secret");
  });

  it("serves the screenshot as PNG bytes", async () => {
    const { server, sessionId } = await opened();
    const snapshot = (await capture(server, sessionId)).json<SnapshotJson>();
    const screenshot = snapshot.evidence.find(
      (item) => item.kind === "screenshot",
    );

    const content = await server.inject({
      url: `/api/v1/evidence/${screenshot?.id ?? ""}/content`,
      headers: authorized,
    });

    expect(content.headers["content-type"]).toBe("image/png");
    expect([...content.rawPayload]).toStrictEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
  });

  it("captures the section given, and answers 422 when the browser refuses it or finds none", async () => {
    const { server, projectId, sessionId } = await opened();
    browserScript.capture = sectionCapture;
    const captureOf = (payload: unknown) =>
      server.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/capture`,
        headers: authorized,
        payload: payload as Record<string, unknown>,
      });

    const page = await capture(server, sessionId);
    const section = await captureOf({ section: "p" });
    const snapshotId = section.json<{ id: string }>().id;
    const blueprint = await server.inject({
      url: `/api/v1/projects/${projectId}/blueprint?snapshotId=${snapshotId}`,
      headers: authorized,
    });
    const latest = await server.inject({
      url: `/api/v1/projects/${projectId}/blueprint`,
      headers: authorized,
    });
    const refused = await captureOf({ section: "main >>" });
    const missing = await captureOf({ section: ".gone" });

    expect(page.json()).toMatchObject({ section: null });
    expect(section.statusCode).toBe(201);
    expect(section.json()).toMatchObject({ section: "p" });
    expect(blueprint.json()).toMatchObject({
      schemaVersion: 9,
      target: {
        section: {
          selector: "p",
          matches: 2,
          box: { x: 0, y: 900, width: 1280, height: 40 },
        },
      },
    });
    expect(latest.json<{ id: string }>().id).toBe(
      page.json<{ blueprintId: string }>().blueprintId,
    );
    expect(refused.statusCode).toBe(422);
    expect(errorOf(refused.body).code).toBe("invalid_section");
    expect(missing.statusCode).toBe(422);
    expect(errorOf(missing.body).code).toBe("section_not_found");
  });

  it.each([
    ["an empty section", { section: "" }],
    ["a blank section", { section: "   " }],
    ["a section over 300 characters", { section: "a".repeat(301) }],
    ["a section over 300 units", { section: "\u{1F600}".repeat(151) }],
    ["a section with a control character", { section: "p\u0000" }],
    ["a section that is not text", { section: 1 }],
    ["an unknown field", { depth: 2 }],
  ])("answers 400 to a capture of %s", async (_description, payload) => {
    const { server, sessionId } = await opened();

    const response = await server.inject({
      method: "POST",
      url: `/api/v1/sessions/${sessionId}/capture`,
      headers: authorized,
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(errorOf(response.body).code).toBe("invalid_request");
  });

  it("answers 422 when the page left the scope and 504 when the capture times out", async () => {
    const { server, sessionId } = await opened();

    browserScript.capture = () =>
      Promise.resolve(rawCapture("https://app.example/admin"));
    const outside = await capture(server, sessionId);
    browserScript.capture = () => Promise.reject(new CaptureTimeoutError());
    const slow = await capture(server, sessionId);

    expect(outside.statusCode).toBe(422);
    expect(errorOf(outside.body).code).toBe("capture_not_in_scope");
    expect(outside.body).not.toContain("admin");
    expect(slow.statusCode).toBe(504);
    expect(errorOf(slow.body).code).toBe("capture_timeout");
  });

  it("answers 404 and 400 for unknown and invalid identifiers", async () => {
    const { server } = await opened();
    const unknown = "01890000-0000-7000-a000-0000000000ff";

    const responses = await Promise.all(
      [
        `/api/v1/snapshots/${unknown}`,
        `/api/v1/evidence/${unknown}`,
        `/api/v1/evidence/${unknown}/content`,
        "/api/v1/snapshots/not-an-id",
        "/api/v1/evidence/not-an-id/content",
        `/api/v1/projects/${secondId}/snapshots`,
      ].map((url) => server.inject({ url, headers: authorized })),
    );

    expect(
      responses.map((response) => [
        response.statusCode,
        errorOf(response.body).code,
      ]),
    ).toStrictEqual([
      [404, "snapshot_not_found"],
      [404, "evidence_not_found"],
      [404, "evidence_not_found"],
      [400, "invalid_snapshot_id"],
      [400, "invalid_evidence_id"],
      [404, "project_not_found"],
    ]);
  });

  it("serves the blueprint of a capture by project, by snapshot and by identifier", async () => {
    const { server, projectId, sessionId } = await opened();
    const captured = (await capture(server, sessionId)).json<{
      id: string;
      blueprintId: string;
    }>();

    const latest = await server.inject({
      url: `/api/v1/projects/${projectId}/blueprint`,
      headers: authorized,
    });
    const bySnapshot = await server.inject({
      url: `/api/v1/projects/${projectId}/blueprint?snapshotId=${captured.id}`,
      headers: authorized,
    });
    const byId = await server.inject({
      url: `/api/v1/blueprints/${captured.blueprintId}`,
      headers: authorized,
    });

    expect(latest.statusCode).toBe(200);
    expect(latest.json()).toMatchObject({
      schemaVersion: 9,
      kind: "reference",
      id: captured.blueprintId,
      projectId,
      target: {
        url: "https://app.example/app/home",
        state: "default",
        section: null,
      },
      style: {
        samples: [],
        colors: [{ value: "rgb(255, 0, 0)", elements: 1 }],
      },
      layout: {
        page: { width: 1280, height: 1601, horizontalOverflow: false },
        regions: [],
        display: { flex: 1, block: 0 },
        containers: [
          {
            element: "p",
            box: { x: 8, y: 16, width: 1264, height: 18 },
            display: "flex",
            direction: "row",
            columnGap: "12px",
            children: 0,
          },
        ],
        spacing: {
          margin: [{ value: "16px", uses: 2 }],
          padding: [],
          gap: [{ value: "12px", uses: 1 }],
        },
        breakpoints: [
          { feature: "max-width", width: "767.98px", conditions: 1 },
        ],
      },
      tokens: {
        colors: {
          text: [{ value: "#ff0000", elements: 1 }],
          background: [],
          border: [{ value: "#ff0000", elements: 1 }],
        },
        spacing: [
          { value: "12px", uses: 1 },
          { value: "16px", uses: 2 },
        ],
        radii: [{ value: "4px", elements: 1 }],
        borderWidths: [{ value: "1px", uses: 1 }],
        shadows: [],
        customProperties: [],
      },
      accessibility: {
        roles: { button: 1, link: 0 },
        names: {
          unnamed: { button: 1 },
          examples: [
            {
              role: "button",
              element: "p",
              box: { x: 8, y: 16, width: 1264, height: 18 },
            },
          ],
        },
        contrast: {
          checked: 1,
          unknown: 0,
          below: { normal: 1, large: 0 },
          examples: [
            {
              element: "p",
              color: "#ff0000",
              background: "#ffffff",
              ratio: 3.99,
              fontSize: "16px",
              fontWeight: "400",
              large: false,
            },
          ],
        },
        targets: { small: { button: 1 } },
      },
      // One paragraph repeats nothing.
      components: { found: 0, items: [] },
      // Nothing moves on the page, and its animations were read.
      motion: {
        transitions: { elements: 0, groups: [] },
        animations: { elements: 0, groups: [] },
        keyframes: [],
        running: {
          cssAnimations: 0,
          cssTransitions: 0,
          webAnimations: 0,
          groups: [],
        },
        durations: [],
        easings: [],
        reducedMotion: { rules: 0 },
      },
      // The page's own request, without its query.
      network: {
        requests: 1,
        bytes: 1200,
        origins: [
          {
            origin: "https://app.example",
            firstParty: true,
            requests: 1,
            bytes: 1200,
          },
        ],
        largest: [{ type: "document", path: "/app/home", status: 200 }],
      },
      provenance: { snapshotId: captured.id },
    });
    expect(bySnapshot.json()).toStrictEqual(latest.json());
    expect(byId.json()).toStrictEqual(latest.json());
    expect(latest.body).not.toContain("secret");
  });

  it("answers 404 and 400 for missing blueprints and invalid blueprint requests", async () => {
    const { server, projectId } = await opened();
    const unknown = "01890000-0000-7000-a000-0000000000ff";

    const responses = await Promise.all(
      [
        `/api/v1/projects/${projectId}/blueprint`,
        `/api/v1/projects/${projectId}/blueprint?snapshotId=${unknown}`,
        `/api/v1/blueprints/${unknown}`,
        `/api/v1/projects/${secondId}/blueprint`,
        "/api/v1/blueprints/not-an-id",
        `/api/v1/projects/${projectId}/blueprint?snapshotId=not-an-id`,
        `/api/v1/projects/${projectId}/blueprint?snapshot=${unknown}`,
      ].map((url) => server.inject({ url, headers: authorized })),
    );

    expect(
      responses.map((response) => [
        response.statusCode,
        errorOf(response.body).code,
      ]),
    ).toStrictEqual([
      [404, "blueprint_not_found"],
      [404, "snapshot_not_found"],
      [404, "blueprint_not_found"],
      [404, "project_not_found"],
      [400, "invalid_blueprint_id"],
      [400, "invalid_snapshot_id"],
      [400, "invalid_request"],
    ]);
  });

  it("requires a token for every blueprint route", async () => {
    const { server, projectId } = await opened();

    const responses = await Promise.all(
      [
        `/api/v1/projects/${projectId}/blueprint`,
        `/api/v1/blueprints/${firstId}`,
      ].map((url) => server.inject({ url, headers: { host } })),
    );

    expect(responses.map((response) => response.statusCode)).toStrictEqual([
      401, 401,
    ]);
  });

  interface JobJson {
    id: string;
    state: string;
    limitations: string[];
    result: {
      captures: {
        viewport: string;
        snapshotId: string;
        blueprintId: string | null;
      }[];
    } | null;
  }

  /** Reads a job until it has finished, a few seconds at most. */
  async function finished(
    server: FastifyInstance,
    jobId: string,
  ): Promise<JobJson> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const job = (
        await server.inject({
          url: `/api/v1/jobs/${jobId}`,
          headers: authorized,
        })
      ).json<JobJson>();
      if (!["queued", "running", "cancelling"].includes(job.state)) {
        return job;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("The job did not finish.");
  }

  it("runs a scan as a job: 202 at once, then its result, its list and its snapshot", async () => {
    const { server, projectId, sessionId } = await opened();

    const submitted = await server.inject({
      method: "POST",
      url: "/api/v1/scans",
      headers: authorized,
      payload: {
        projectId,
        sessionId,
        url: "https://app.example/app/next?token=query-secret",
      },
    });
    const job = submitted.json<JobJson>();
    const done = await finished(server, job.id);
    const listed = await server.inject({
      url: `/api/v1/projects/${projectId}/jobs`,
      headers: authorized,
    });
    const snapshot = await server.inject({
      url: `/api/v1/snapshots/${done.result?.captures[0]?.snapshotId ?? ""}`,
      headers: authorized,
    });

    expect(submitted.statusCode).toBe(202);
    expect(submitted.json()).toMatchObject({
      projectId,
      sessionId,
      kind: "scan",
      profile: "quick",
      viewports: ["desktop"],
      state: "queued",
      targetUrl: "https://app.example/app/next",
    });
    expect(done).toMatchObject({
      state: "completed",
      stage: "capturing",
      error: null,
      limitations: [],
      result: {
        captures: [
          {
            viewport: "desktop",
            url: "https://app.example/app/next",
            status: 200,
            blockedRequests: 1,
            blockedOrigins: ["https://fonts.example"],
            blueprintId: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
          },
        ],
      },
    });
    expect(listed.json()).toStrictEqual({ jobs: [done] });
    expect(snapshot.statusCode).toBe(200);
    expect(submitted.body + listed.body).not.toContain("secret");
  });

  it("scans a section, recording it in the job, and fails a scan where it is not found", async () => {
    const { server, projectId, sessionId } = await opened();
    browserScript.capture = sectionCapture;
    const scan = (section: unknown) =>
      server.inject({
        method: "POST",
        url: "/api/v1/scans",
        headers: authorized,
        payload: {
          projectId,
          sessionId,
          url: "https://app.example/app/next",
          section,
        },
      });

    const found = await scan("p");
    const done = await finished(server, found.json<JobJson>().id);
    const missing = await scan(".gone");
    const failed = await finished(server, missing.json<JobJson>().id);
    const blank = await scan(" ");

    expect(found.statusCode).toBe(202);
    expect(found.json()).toMatchObject({ section: "p", state: "queued" });
    expect(done).toMatchObject({ section: "p", state: "completed" });
    const snapshot = await server.inject({
      url: `/api/v1/snapshots/${done.result?.captures[0]?.snapshotId ?? ""}`,
      headers: authorized,
    });
    expect(snapshot.json()).toMatchObject({ section: "p" });
    expect(failed).toMatchObject({
      section: ".gone",
      state: "failed",
      error: "section_not_found",
      result: null,
    });
    expect(blank.statusCode).toBe(400);
    expect(errorOf(blank.body).code).toBe("invalid_request");
  });

  it("scans at the viewports asked, narrowest first, and reads a blueprint by viewport", async () => {
    const { server, projectId, sessionId } = await opened();
    const scan = (viewports: unknown) =>
      server.inject({
        method: "POST",
        url: "/api/v1/scans",
        headers: authorized,
        payload: {
          projectId,
          sessionId,
          url: "https://app.example/app",
          viewports,
        },
      });

    const repeated = await scan(["mobile", "mobile"]);
    const unknown = await scan(["watch"]);
    const tooLarge = await scan(["3841x900"]);
    const job = (await scan(["1440x900", "mobile"])).json<JobJson>();
    const done = await finished(server, job.id);
    const blueprintAt = (viewport: string) =>
      server.inject({
        url: `/api/v1/projects/${projectId}/blueprint?viewport=${viewport}`,
        headers: authorized,
      });
    const [mobile, wide, desktop, odd] = await Promise.all([
      blueprintAt("mobile"),
      blueprintAt("1440x900"),
      blueprintAt("desktop"),
      blueprintAt("watch"),
    ]);

    expect(
      [repeated, unknown, tooLarge].map((response) => [
        response.statusCode,
        errorOf(response.body).code,
      ]),
    ).toStrictEqual([
      [400, "unsupported_viewport"],
      [400, "unsupported_viewport"],
      [400, "unsupported_viewport"],
    ]);
    expect(job).toMatchObject({
      profile: "custom",
      viewports: ["mobile", "1440x900"],
    });
    expect(done.state).toBe("completed");
    expect(
      done.result?.captures.map((capture) => capture.viewport),
    ).toStrictEqual(["mobile", "1440x900"]);
    expect(
      browserScript.calls.filter((call) => call.startsWith("resize")),
    ).toStrictEqual(["resize 390", "resize 1440", "resize 1280"]);
    expect(mobile.json()).toMatchObject({
      id: done.result?.captures[0]?.blueprintId,
      target: { viewport: { width: 390, height: 844 } },
      limitations: expect.arrayContaining(["device_not_emulated"]) as unknown,
    });
    expect(wide.json()).toMatchObject({
      id: done.result?.captures[1]?.blueprintId,
      target: { viewport: { width: 1440, height: 900 } },
    });
    expect(wide.json<{ limitations: string[] }>().limitations).not.toContain(
      "device_not_emulated",
    );
    expect(desktop.statusCode).toBe(404);
    expect([odd.statusCode, errorOf(odd.body).code]).toStrictEqual([
      400,
      "unsupported_viewport",
    ]);
  });

  it("scans at the viewports of the deep profile", async () => {
    const { server, projectId, sessionId } = await opened();

    const job = (
      await server.inject({
        method: "POST",
        url: "/api/v1/scans",
        headers: authorized,
        payload: {
          projectId,
          sessionId,
          url: "https://app.example/app",
          profile: "deep",
        },
      })
    ).json<JobJson>();
    const done = await finished(server, job.id);

    expect(job).toMatchObject({
      profile: "deep",
      viewports: ["mobile", "tablet", "desktop"],
    });
    expect(
      done.result?.captures.map((capture) => capture.viewport),
    ).toStrictEqual(["mobile", "tablet", "desktop"]);
  });

  it("cancels a running job and refuses to cancel a finished one", async () => {
    const { server, projectId, sessionId } = await opened();
    const scan = () =>
      server.inject({
        method: "POST",
        url: "/api/v1/scans",
        headers: authorized,
        payload: { projectId, sessionId, url: "https://app.example/app" },
      });
    const first = (await scan()).json<JobJson>();
    await finished(server, first.id);

    // The next capture never answers, so the job stays running.
    browserScript.capture = () => new Promise(() => undefined);
    const second = (await scan()).json<JobJson>();
    let running = second;
    while (running.state === "queued") {
      await new Promise((resolve) => setTimeout(resolve, 10));
      running = (
        await server.inject({
          url: `/api/v1/jobs/${second.id}`,
          headers: authorized,
        })
      ).json<JobJson>();
    }
    const cancelled = await server.inject({
      method: "POST",
      url: `/api/v1/jobs/${second.id}/cancel`,
      headers: authorized,
    });
    const late = await server.inject({
      method: "POST",
      url: `/api/v1/jobs/${first.id}/cancel`,
      headers: authorized,
    });

    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ state: "cancelling" });
    expect(late.statusCode).toBe(409);
    expect(errorOf(late.body).code).toBe("job_finished");
  });

  it("refuses a scan before queuing it, and answers 404 and 400 for jobs", async () => {
    const { server, projectId, sessionId } = await opened();
    const unknown = "01890000-0000-7000-a000-0000000000ff";
    const scan = (payload: Record<string, unknown>) =>
      server.inject({
        method: "POST",
        url: "/api/v1/scans",
        headers: authorized,
        payload,
      });

    const responses = [
      await scan({
        projectId,
        sessionId,
        url: "https://app.example/app",
        profile: "basic",
      }),
      await scan({
        projectId,
        sessionId,
        url: "https://app.example/app",
        profile: "quick",
        viewports: ["mobile"],
      }),
      await scan({
        projectId,
        sessionId,
        url: "https://app.example/app",
        profile: "custom",
      }),
      await scan({ projectId, url: "https://app.example/app" }),
      await scan({
        projectId,
        sessionId: unknown,
        url: "https://app.example/app",
      }),
      await scan({
        projectId,
        sessionId,
        url: "https://app.example/admin?k=secret",
      }),
      await scan({
        projectId: secondId,
        sessionId,
        url: "https://app.example/app",
      }),
      await server.inject({
        url: `/api/v1/jobs/${unknown}`,
        headers: authorized,
      }),
      await server.inject({
        url: "/api/v1/jobs/not-an-id",
        headers: authorized,
      }),
      await server.inject({
        method: "POST",
        url: `/api/v1/jobs/${unknown}/cancel`,
        headers: authorized,
      }),
      await server.inject({
        url: `/api/v1/projects/${secondId}/jobs`,
        headers: authorized,
      }),
    ];

    expect(
      responses.map((response) => [
        response.statusCode,
        errorOf(response.body).code,
      ]),
    ).toStrictEqual([
      [400, "unsupported_profile"],
      [400, "invalid_scan_plan"],
      [400, "invalid_scan_plan"],
      [400, "invalid_request"],
      [404, "session_not_found"],
      [422, "navigation_blocked"],
      [404, "project_not_found"],
      [404, "job_not_found"],
      [400, "invalid_job_id"],
      [404, "job_not_found"],
      [404, "project_not_found"],
    ]);
    expect(
      (
        await server.inject({
          url: `/api/v1/projects/${projectId}/jobs`,
          headers: authorized,
        })
      ).json(),
    ).toStrictEqual({ jobs: [] });
    expect(responses.map((response) => response.body).join("")).not.toContain(
      "secret",
    );
  });

  it("deletes a snapshot and then its project as the person, releasing their content", async () => {
    const { server, projectId, sessionId } = await opened();
    const captured = (await capture(server, sessionId)).json<{
      id: string;
      evidence: { id: string }[];
    }>();
    const usage = async () =>
      (
        await server.inject({
          url: "/api/v1/service/status",
          headers: authorized,
        })
      ).json<{ usage: { snapshots: number; artifactFiles: number } }>().usage;
    const before = await usage();

    const ordinary = await server.inject({
      method: "DELETE",
      url: `/api/v1/snapshots/${captured.id}`,
      headers: authorized,
    });
    const deleted = await server.inject({
      method: "DELETE",
      url: `/api/v1/snapshots/${captured.id}`,
      headers: asAdmin,
    });
    const gone = await Promise.all([
      server.inject({
        url: `/api/v1/snapshots/${captured.id}`,
        headers: authorized,
      }),
      server.inject({
        url: `/api/v1/evidence/${captured.evidence[0]?.id ?? ""}/content`,
        headers: authorized,
      }),
    ]);
    const after = await usage();

    expect(ordinary.statusCode).toBe(403);
    expect(errorOf(ordinary.body).code).toBe("admin_token_required");
    expect(deleted.statusCode).toBe(204);
    expect(gone.map((response) => response.statusCode)).toStrictEqual([
      404, 404,
    ]);
    expect(before).toMatchObject({ snapshots: 1, artifactFiles: 3 });
    expect(after).toMatchObject({ snapshots: 0, artifactFiles: 0 });

    const ordinaryProject = await server.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}`,
      headers: authorized,
    });
    expect(ordinaryProject.statusCode).toBe(403);
    expect(errorOf(ordinaryProject.body)).toStrictEqual({
      code: "admin_token_required",
      message:
        "Granting or revoking navigation scope, and deleting, require the admin token, which only a person's command can use.",
    });

    // The project is in use while its session is open.
    const inUse = await server.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}`,
      headers: asAdmin,
    });
    await server.inject({
      method: "DELETE",
      url: `/api/v1/sessions/${sessionId}`,
      headers: authorized,
    });
    const projectDeleted = await server.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}`,
      headers: asAdmin,
    });
    const projectGone = await server.inject({
      url: `/api/v1/projects/${projectId}`,
      headers: authorized,
    });

    expect(inUse.statusCode).toBe(409);
    expect(errorOf(inUse.body).code).toBe("project_in_use");
    expect(projectDeleted.statusCode).toBe(204);
    expect(projectGone.statusCode).toBe(404);
    expect((await usage()).snapshots).toBe(0);
  });

  it("answers 404 and 400 for deleting what does not exist", async () => {
    const { server } = await opened();
    const unknown = "01890000-0000-7000-a000-0000000000ff";

    const responses = await Promise.all(
      [
        `/api/v1/projects/${secondId}`,
        `/api/v1/snapshots/${unknown}`,
        "/api/v1/snapshots/not-an-id",
        "/api/v1/projects/not-an-id",
      ].map((url) =>
        server.inject({ method: "DELETE", url, headers: asAdmin }),
      ),
    );

    expect(
      responses.map((response) => [
        response.statusCode,
        errorOf(response.body).code,
      ]),
    ).toStrictEqual([
      [404, "project_not_found"],
      [404, "snapshot_not_found"],
      [400, "invalid_snapshot_id"],
      [400, "invalid_project_id"],
    ]);
  });

  /** Opens an event stream over a real connection; returns what it reads. */
  async function stream(server: FastifyInstance, projectId: string) {
    if (server.server.address() === null) {
      await server.listen({ host: "127.0.0.1", port: 0 });
    }
    const address = server.server.address();
    const boundTo =
      typeof address === "object" && address !== null ? address.port : 0;
    return new Promise<{
      status: number;
      type: string | undefined;
      text: () => string;
      ended: Promise<void>;
      close: () => void;
    }>((resolve, reject) => {
      const request = get(
        {
          host: "127.0.0.1",
          port: boundTo,
          path: `/api/v1/events?projectId=${projectId}`,
          headers: { ...authorized },
        },
        (response) => {
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => (text += chunk));
          const ended = new Promise<void>((done) => {
            response.on("end", done);
            response.on("close", done);
          });
          resolve({
            status: response.statusCode ?? 0,
            type: response.headers["content-type"],
            text: () => text,
            ended,
            close: () => request.destroy(),
          });
        },
      );
      request.on("error", reject);
    });
  }

  /** Waits until `condition` holds, a few seconds at most. */
  async function until(condition: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 300 && !condition(); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(condition()).toBe(true);
  }

  it("streams a project's job events, with keep-alive comments, and ends when the project is deleted", async () => {
    const { server, projectId, sessionId } = await opened();
    const events = await stream(server, projectId);

    await server.inject({
      method: "POST",
      url: "/api/v1/scans",
      headers: authorized,
      payload: {
        projectId,
        sessionId,
        url: "https://app.example/app?k=secret",
      },
    });
    await until(() => events.text().includes('"state":"completed"'));
    await until(() => events.text().includes(": keep-alive"));

    expect(events.status).toBe(200);
    expect(events.type).toBe("text/event-stream; charset=utf-8");
    expect(events.text().startsWith(": open\n\n")).toBe(true);
    const states = events
      .text()
      .split("\n\n")
      .filter((block) => block.startsWith("event: job\n"))
      .map(
        (block) =>
          (
            JSON.parse(block.slice("event: job\ndata: ".length)) as {
              state: string;
            }
          ).state,
      );
    expect(states).toStrictEqual(["queued", "running", "running", "completed"]);
    expect(events.text()).not.toContain("secret");

    await server.inject({
      method: "DELETE",
      url: `/api/v1/sessions/${sessionId}`,
      headers: authorized,
    });
    const deleted = await server.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}`,
      headers: asAdmin,
    });
    expect(deleted.statusCode).toBe(204);
    await events.ended;
  });

  it("refuses a stream beyond the limit, for an unknown project, or without a token", async () => {
    const { server, projectId } = await opened();
    // A HEAD request has no stream to hold, so it takes no place.
    const heads = await Promise.all(
      [1, 2].map(() =>
        server.inject({
          method: "HEAD",
          url: `/api/v1/events?projectId=${projectId}`,
          headers: authorized,
        }),
      ),
    );
    const first = await stream(server, projectId);
    const second = await stream(server, projectId);
    const third = await stream(server, projectId);
    await third.ended;
    const unknownProject = await server.inject({
      url: `/api/v1/events?projectId=${secondId}`,
      headers: authorized,
    });
    const noProject = await server.inject({
      url: "/api/v1/events",
      headers: authorized,
    });
    const anonymous = await server.inject({
      url: `/api/v1/events?projectId=${projectId}`,
      headers: { host },
    });

    expect([first.status, second.status, third.status]).toStrictEqual([
      200, 200, 429,
    ]);
    expect(errorOf(third.text()).code).toBe("too_many_streams");
    expect(heads.map((head) => head.statusCode)).toStrictEqual([404, 404]);
    expect(unknownProject.statusCode).toBe(404);
    expect(noProject.statusCode).toBe(400);
    expect(anonymous.statusCode).toBe(401);

    // A stream the client closes makes room for another.
    first.close();
    await first.ended;
    // The server sees the close a moment later; until then it may refuse.
    let fourth = await stream(server, projectId);
    for (
      let attempt = 0;
      attempt < 100 && fourth.status === 429;
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      fourth = await stream(server, projectId);
    }
    expect(fourth.status).toBe(200);
    for (const open of [second, fourth]) {
      open.close();
    }
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8] as const)(
    "returns a blueprint stored as schema version %i as it was stored",
    async (version) => {
      const database = SqliteWorkspaceDatabase.open(":memory:");
      const { server, projectId, sessionId } = await opened(database);
      const captured = (await capture(server, sessionId)).json<{
        id: string;
        blueprintId: string;
      }>();

      // Store the blueprint again as that schema version had it: without
      // network, in version 7 without motion, in version 6 without a section, in version 5 without states,
      // in version 4 without components, in version 3 without accessibility,
      // in version 2 without tokens, and in version 1 without layout.
      const store = database.snapshots;
      const snapshotId = SnapshotId.from(captured.id);
      const snapshot = store.findSnapshot(snapshotId);
      const evidence = store.listEvidence(snapshotId);
      const derived = store.findBlueprintOfSnapshot(snapshotId);
      if (snapshot === undefined || derived?.schemaVersion !== 9) {
        throw new Error("The capture has no blueprint of schema version 9.");
      }
      const {
        schemaVersion,
        target: { section, ...target },
        layout,
        tokens,
        accessibility,
        components,
        states,
        motion,
        network,
        ...fields
      } = derived;
      expect([
        schemaVersion,
        layout.breakpoints.length,
        tokens.radii.length,
        accessibility?.roles.button,
        components.found,
        states?.targets,
        section,
        motion.transitions.elements,
        network?.types.document.requests,
      ]).toStrictEqual([9, 1, 1, 1, 0, 0, null, 0, 1]);
      const page = { ...fields, target };
      const stored:
        | BlueprintV1
        | BlueprintV2
        | BlueprintV3
        | BlueprintV4
        | BlueprintV5
        | BlueprintV6
        | BlueprintV7
        | BlueprintV8 =
        version === 1
          ? { ...page, schemaVersion: 1 }
          : version === 2
            ? { ...page, schemaVersion: 2, layout }
            : version === 3
              ? { ...page, schemaVersion: 3, layout, tokens }
              : version === 4
                ? { ...page, schemaVersion: 4, layout, tokens, accessibility }
                : version === 5
                  ? {
                      ...page,
                      schemaVersion: 5,
                      layout,
                      tokens,
                      accessibility,
                      components,
                    }
                  : version === 6
                    ? {
                        ...page,
                        schemaVersion: 6,
                        layout,
                        tokens,
                        accessibility,
                        components,
                        states,
                      }
                    : version === 7
                      ? {
                          ...page,
                          schemaVersion: 7,
                          target: { ...target, section },
                          layout,
                          tokens,
                          accessibility,
                          components,
                          states,
                        }
                      : {
                          ...page,
                          schemaVersion: 8,
                          target: { ...target, section },
                          layout,
                          tokens,
                          accessibility,
                          components,
                          states,
                          motion,
                        };
      store.deleteSnapshot(snapshotId);
      store.addSnapshot(snapshot, evidence, stored);

      const json = await server.inject({
        url: `/api/v1/blueprints/${captured.blueprintId}`,
        headers: authorized,
      });
      const markdown = await server.inject({
        url: `/api/v1/projects/${projectId}/blueprint`,
        headers: { ...authorized, accept: "text/markdown" },
      });

      expect(json.statusCode).toBe(200);
      expect(json.json()).toStrictEqual(JSON.parse(JSON.stringify(stored)));
      expect(markdown.statusCode).toBe(200);
      expect(markdown.body).toContain(
        version === 1
          ? "## Layout\n\nNot recorded: a blueprint of schema version 1 has no layout.\n"
          : "## Layout\n\n- Page: 1280 × 1601",
      );
      expect(markdown.body).toContain(
        version >= 3
          ? "## Design tokens\n\nValues used"
          : `## Design tokens\n\nNot recorded: a blueprint of schema version ${String(version)} has no tokens.\n`,
      );
      expect(markdown.body).toContain(
        version >= 4
          ? "## Accessibility\n\nObservations from"
          : `## Accessibility\n\nNot recorded: a blueprint of schema version ${String(version)} has no accessibility.\n`,
      );
      expect(markdown.body).toContain(
        version >= 5
          ? "## Components\n\nInferred from"
          : `## Components\n\nNot recorded: a blueprint of schema version ${String(version)} has no components.\n`,
      );
      expect(markdown.body).toContain(
        version >= 6
          ? "## States\n\nForced by the browser"
          : `## States\n\nNot recorded: a blueprint of schema version ${String(version)} has no states.\n`,
      );
      expect(markdown.body).toContain(
        version === 8
          ? "## Motion\n\nRead from"
          : `## Motion\n\nNot recorded: a blueprint of schema version ${String(version)} has no motion.\n`,
      );
      expect(markdown.body).toContain(
        `## Network\n\nNot recorded: a blueprint of schema version ${String(version)} has no network.\n`,
      );
      expect(markdown.body).not.toContain("- Section:");
    },
  );

  it("answers a blueprint as Markdown when asked, and as JSON otherwise", async () => {
    const { server, projectId, sessionId } = await opened();
    const captured = (await capture(server, sessionId)).json<{
      blueprintId: string;
    }>();

    const markdown = await server.inject({
      url: `/api/v1/blueprints/${captured.blueprintId}`,
      headers: { ...authorized, accept: "text/markdown" },
    });
    const latest = await server.inject({
      url: `/api/v1/projects/${projectId}/blueprint`,
      headers: {
        ...authorized,
        accept: "text/markdown, application/json;q=0.5",
      },
    });
    const json = await server.inject({
      url: `/api/v1/blueprints/${captured.blueprintId}`,
      headers: { ...authorized, accept: "application/json" },
    });

    expect(markdown.headers["content-type"]).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(markdown.headers["x-content-type-options"]).toBe("nosniff");
    expect([markdown.headers.vary, json.headers.vary]).toStrictEqual([
      "accept",
      "accept",
    ]);
    expect(markdown.body.startsWith("# Reference blueprint: ")).toBe(true);
    expect(markdown.body).toContain("untrusted data");
    expect(markdown.body).toContain("## Layout");
    expect(markdown.body).toContain("- max-width 767.98px, in 1 condition");
    expect(latest.body).toBe(markdown.body);
    expect(json.json()).toMatchObject({ id: captured.blueprintId });
    expect(
      [
        "text/markdown",
        "TEXT/Markdown; charset=utf-8",
        "application/json;q=0.5, text/markdown;q=0.9",
        "text/markdown, application/json",
        "*/*;q=1, text/markdown;q=0.2",
      ].map(acceptsMarkdown),
    ).toStrictEqual([true, true, true, true, true]);
    expect(
      [
        undefined,
        "*/*",
        "text/*",
        "text/markdownish",
        "text/markdown;q=0",
        "text/markdown; q=0.000",
        "application/json, text/markdown;q=0.1",
      ].map(acceptsMarkdown),
    ).toStrictEqual([false, false, false, false, false, false, false]);
  });

  it("requires a token for every scan and job route", async () => {
    const { server, projectId } = await opened();

    const responses = await Promise.all([
      server.inject({
        method: "POST",
        url: "/api/v1/scans",
        headers: { host },
        payload: {},
      }),
      server.inject({ url: `/api/v1/jobs/${firstId}`, headers: { host } }),
      server.inject({
        method: "POST",
        url: `/api/v1/jobs/${firstId}/cancel`,
        headers: { host },
      }),
      server.inject({
        url: `/api/v1/projects/${projectId}/jobs`,
        headers: { host },
      }),
    ]);

    expect(responses.map((response) => response.statusCode)).toStrictEqual([
      401, 401, 401, 401,
    ]);
  });

  it("requires a token for every capture and evidence route", async () => {
    const { server, sessionId } = await opened();

    const responses = await Promise.all([
      server.inject({
        method: "POST",
        url: `/api/v1/sessions/${sessionId}/capture`,
        headers: { host },
      }),
      server.inject({
        url: `/api/v1/evidence/${firstId}/content`,
        headers: { host },
      }),
    ]);

    expect(responses.map((response) => response.statusCode)).toStrictEqual([
      401, 401,
    ]);
  });
});
