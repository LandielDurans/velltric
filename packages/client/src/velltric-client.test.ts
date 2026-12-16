import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import {
  DaemonUnreachableError,
  InvalidResponseError,
  VelltricApiError,
} from "./client-errors.js";
import { VelltricClient } from "./velltric-client.js";

const token = "client-test-token-0123456789";

interface Recorded {
  method: string | undefined;
  url: string | undefined;
  authorization: string | undefined;
  contentType: string | undefined;
  body: string;
}

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise((resolve) => server.close(resolve));
  }
});

/** Starts a server that answers every request with the given status and body. */
async function serve(
  status: number,
  body: string,
): Promise<{ client: VelltricClient; requests: Recorded[]; port: number }> {
  const requests: Recorded[] = [];
  const server = createServer((request: IncomingMessage, response) => {
    let received = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      received += chunk;
    });
    request.on("end", () => {
      requests.push({
        method: request.method,
        url: request.url,
        authorization: request.headers.authorization,
        contentType: request.headers["content-type"],
        body: received,
      });
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    client: new VelltricClient({
      baseUrl: `http://127.0.0.1:${String(port)}/api/v1/`,
      token,
    }),
    requests,
    port,
  };
}

/** Starts a server that answers every request with `handler`. */
async function serveWith(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<VelltricClient> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return new VelltricClient({
    baseUrl: `http://127.0.0.1:${String(port)}/api/v1`,
    token,
  });
}

const streamedJob = {
  id: "j1",
  projectId: "p/1",
  sessionId: "s1",
  kind: "scan",
  profile: "quick",
  viewports: ["desktop"],
  section: null,
  state: "running",
  stage: "navigating",
  targetUrl: "https://a.example/app",
  createdAt: "2026-11-30T12:00:00.000Z",
  startedAt: "2026-11-30T12:00:01.000Z",
  finishedAt: null,
  result: null,
  error: null,
  limitations: [],
};

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) {
    items.push(item);
  }
  return items;
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the request to fail.");
}

describe("VelltricClient", () => {
  it("creates a project with a JSON body and the bearer token", async () => {
    const { client, requests } = await serve(
      201,
      JSON.stringify({ id: "p1", name: "Demo" }),
    );

    expect(await client.createProject("Demo")).toStrictEqual({
      id: "p1",
      name: "Demo",
    });
    expect(requests).toStrictEqual([
      {
        method: "POST",
        url: "/api/v1/projects",
        authorization: `Bearer ${token}`,
        contentType: "application/json",
        body: JSON.stringify({ name: "Demo" }),
      },
    ]);
  });

  it("lists projects, reads health and gets a project by an encoded identifier", async () => {
    const listing = await serve(200, JSON.stringify({ projects: [] }));
    expect(await listing.client.listProjects()).toStrictEqual({ projects: [] });

    const health = await serve(
      200,
      JSON.stringify({ status: "ok", instanceId: "i", version: "v" }),
    );
    expect((await health.client.health()).instanceId).toBe("i");
    expect(health.requests[0]?.url).toBe("/api/v1/health");

    const project = await serve(200, JSON.stringify({ id: "a/b", name: "x" }));
    await project.client.getProject("a/b");
    expect(project.requests[0]?.url).toBe("/api/v1/projects/a%2Fb");
  });

  it("adds and lists references of a URL-encoded project", async () => {
    const reference = {
      id: "r1",
      projectId: "a/b",
      role: "primary",
      url: "https://a.example/",
    };
    const added = await serve(201, JSON.stringify(reference));
    expect(
      await added.client.addReference("a/b", {
        url: "https://a.example/",
        role: "primary",
      }),
    ).toStrictEqual(reference);
    expect(added.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/projects/a%2Fb/references",
      body: JSON.stringify({ url: "https://a.example/", role: "primary" }),
    });

    const listed = await serve(
      200,
      JSON.stringify({ references: [reference] }),
    );
    expect(await listed.client.listReferences("a/b")).toStrictEqual({
      references: [reference],
    });
    expect(listed.requests[0]).toMatchObject({
      method: "GET",
      url: "/api/v1/projects/a%2Fb/references",
    });
  });

  it("grants, lists, revokes and checks scope of a URL-encoded project", async () => {
    const grant = {
      id: "g1",
      projectId: "a/b",
      origin: "https://a.example",
      pathPrefix: "/app",
      allowPrivateNetwork: false,
    };
    const granted = await serve(201, JSON.stringify(grant));
    expect(
      await granted.client.grantScope("a/b", {
        origin: "https://a.example",
        pathPrefix: "/app",
        allowPrivateNetwork: false,
      }),
    ).toStrictEqual(grant);
    expect(granted.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/projects/a%2Fb/scope/grants",
      body: JSON.stringify({
        origin: "https://a.example",
        pathPrefix: "/app",
        allowPrivateNetwork: false,
      }),
    });

    const minimal = await serve(201, JSON.stringify(grant));
    await minimal.client.grantScope("p", { origin: "https://a.example" });
    expect(minimal.requests[0]?.body).toBe(
      JSON.stringify({ origin: "https://a.example" }),
    );

    const listed = await serve(200, JSON.stringify({ grants: [grant] }));
    expect(await listed.client.listScopeGrants("a/b")).toStrictEqual({
      grants: [grant],
    });
    expect(listed.requests[0]).toMatchObject({
      method: "GET",
      url: "/api/v1/projects/a%2Fb/scope/grants",
    });

    const revoked = await serve(204, "");
    await revoked.client.revokeScopeGrant("a/b", "g/1");
    expect(revoked.requests[0]).toMatchObject({
      method: "DELETE",
      url: "/api/v1/projects/a%2Fb/scope/grants/g%2F1",
      contentType: undefined,
      body: "",
    });

    const decision = {
      allowed: true,
      reason: "granted",
      addresses: ["1.1.1.1"],
    };
    const checked = await serve(200, JSON.stringify(decision));
    expect(
      await checked.client.checkScope("a/b", "https://a.example/x"),
    ).toStrictEqual(decision);
    expect(checked.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/projects/a%2Fb/scope/check",
      body: JSON.stringify({ url: "https://a.example/x" }),
    });
  });

  it("opens, lists, navigates and closes sessions with encoded identifiers", async () => {
    const session = { id: "s/1", projectId: "a/b", state: "open" };
    const opened = await serve(201, JSON.stringify(session));
    expect(await opened.client.openSession("a/b")).toStrictEqual(session);
    expect(opened.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/projects/a%2Fb/sessions",
      contentType: undefined,
      body: "",
    });

    const listed = await serve(200, JSON.stringify({ sessions: [session] }));
    expect(await listed.client.listSessions("a/b")).toStrictEqual({
      sessions: [session],
    });
    expect(listed.requests[0]?.url).toBe("/api/v1/projects/a%2Fb/sessions");

    const navigation = {
      url: "https://a.example/app",
      status: 200,
      redirected: true,
      blockedRequests: 2,
      blockedOrigins: ["https://fonts.example"],
    };
    const navigated = await serve(200, JSON.stringify(navigation));
    expect(
      await navigated.client.navigate("s/1", "https://a.example/app?x=1"),
    ).toStrictEqual(navigation);
    expect(navigated.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/sessions/s%2F1/navigate",
      body: JSON.stringify({ url: "https://a.example/app?x=1" }),
    });

    const closed = await serve(204, "");
    await closed.client.closeSession("s/1");
    expect(closed.requests[0]).toMatchObject({
      method: "DELETE",
      url: "/api/v1/sessions/s%2F1",
    });
  });

  it("refuses a navigation result that carries page content", async () => {
    const { client } = await serve(
      200,
      JSON.stringify({
        url: "u",
        status: 200,
        redirected: false,
        blockedRequests: 0,
        blockedOrigins: [],
        html: "<p>",
      }),
    );

    expect(await failureOf(client.navigate("s", "u"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("captures, lists and reads snapshots and evidence with encoded identifiers", async () => {
    const evidence = {
      id: "e/1",
      snapshotId: "s/1",
      projectId: "p/1",
      kind: "dom",
      mediaType: "text/html; charset=utf-8",
      byteSize: 3,
      sha256: "a".repeat(64),
    };
    const snapshot = {
      id: "s/1",
      projectId: "p/1",
      url: "https://a.example/app",
      viewport: { width: 1280, height: 800 },
      section: null,
      capturedAt: "2026-11-29T12:00:00.000Z",
      complete: true,
      limitations: [],
      evidence: [evidence],
    };

    const captured = await serve(
      201,
      JSON.stringify({ ...snapshot, blueprintId: "b/1" }),
    );
    expect(await captured.client.capture("x/1")).toStrictEqual({
      ...snapshot,
      blueprintId: "b/1",
    });
    expect(captured.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/sessions/x%2F1/capture",
      body: "",
    });

    const section = await serve(
      201,
      JSON.stringify({ ...snapshot, section: ".card", blueprintId: null }),
    );
    expect((await section.client.capture("x/1", ".card")).section).toBe(
      ".card",
    );
    expect(JSON.parse(section.requests[0]?.body ?? "")).toStrictEqual({
      section: ".card",
    });

    const listed = await serve(200, JSON.stringify({ snapshots: [snapshot] }));
    expect(await listed.client.listSnapshots("p/1")).toStrictEqual({
      snapshots: [snapshot],
    });
    expect(listed.requests[0]?.url).toBe("/api/v1/projects/p%2F1/snapshots");

    const got = await serve(200, JSON.stringify(snapshot));
    await got.client.getSnapshot("s/1");
    expect(got.requests[0]?.url).toBe("/api/v1/snapshots/s%2F1");

    const meta = await serve(200, JSON.stringify(evidence));
    expect(await meta.client.getEvidence("e/1")).toStrictEqual(evidence);
    expect(meta.requests[0]?.url).toBe("/api/v1/evidence/e%2F1");
  });

  it("reads blueprints by project, by snapshot and by identifier, encoding them", async () => {
    const zero = (keys: string[]) =>
      Object.fromEntries(keys.map((key) => [key, 0]));
    const blueprint = {
      schemaVersion: 1,
      kind: "reference",
      id: "b/1",
      projectId: "p/1",
      referenceId: null,
      revision: 1,
      target: {
        url: "https://a.example/app",
        title: "",
        language: "",
        viewport: { width: 1280, height: 800 },
        capturedAt: "2026-11-30T12:00:00.000Z",
        state: "default",
      },
      structure: {
        headings: [],
        landmarks: {
          elements: zero([
            "header",
            "nav",
            "main",
            "aside",
            "footer",
            "form",
            "section",
            "article",
          ]),
          roles: zero([
            "banner",
            "navigation",
            "main",
            "complementary",
            "contentinfo",
            "form",
            "region",
            "search",
          ]),
        },
        links: {
          total: 0,
          sameOrigin: 0,
          otherOrigin: 0,
          nonHttp: 0,
          sameOriginPaths: [],
        },
        images: { total: 0, withoutAlt: 0 },
        forms: {
          total: 0,
          fields: zero([
            "text",
            "search",
            "email",
            "url",
            "tel",
            "password",
            "number",
            "range",
            "date",
            "datetime-local",
            "month",
            "week",
            "time",
            "color",
            "checkbox",
            "radio",
            "file",
            "hidden",
            "select",
            "textarea",
          ]),
          buttons: 0,
        },
      },
      style: {
        colors: [],
        fontFamilies: [],
        fontSizes: [],
        fontWeights: [],
        samples: [],
      },
      coverage: {
        pages: 1,
        viewports: [{ width: 1280, height: 800 }],
        states: ["default"],
        notCovered: ["other_pages"],
      },
      limitations: [],
      provenance: {
        snapshotId: "s/1",
        evidence: [],
        producer: { name: "velltric", version: "0.1.0" },
        derivedAt: "2026-11-30T12:00:01.000Z",
      },
    };

    const latest = await serve(200, JSON.stringify(blueprint));
    expect(await latest.client.getProjectBlueprint("p/1")).toStrictEqual(
      blueprint,
    );
    expect(latest.requests[0]?.url).toBe("/api/v1/projects/p%2F1/blueprint");

    const ofSnapshot = await serve(200, JSON.stringify(blueprint));
    await ofSnapshot.client.getProjectBlueprint("p/1", "s/1&x=1");
    expect(ofSnapshot.requests[0]?.url).toBe(
      "/api/v1/projects/p%2F1/blueprint?snapshotId=s%2F1%26x%3D1",
    );

    const atViewport = await serve(200, JSON.stringify(blueprint));
    await atViewport.client.getProjectBlueprint("p/1", undefined, "mobile");
    await atViewport.client.getProjectBlueprint("p/1", "s/1", "tablet");
    await atViewport.client.getProjectBlueprint("p/1", undefined, "1440x900");
    expect(atViewport.requests.map((request) => request.url)).toStrictEqual([
      "/api/v1/projects/p%2F1/blueprint?viewport=mobile",
      "/api/v1/projects/p%2F1/blueprint?snapshotId=s%2F1&viewport=tablet",
      "/api/v1/projects/p%2F1/blueprint?viewport=1440x900",
    ]);

    const byId = await serve(200, JSON.stringify(blueprint));
    await byId.client.getBlueprint("b/1");
    expect(byId.requests[0]?.url).toBe("/api/v1/blueprints/b%2F1");

    // Schema version 2 adds the layout; version 1, stored before, has none.
    const laidOut = {
      ...blueprint,
      schemaVersion: 2,
      layout: {
        page: { width: 1280, height: 800, horizontalOverflow: false },
        regions: [],
        display: zero([
          "block",
          "inline",
          "inline-block",
          "flex",
          "inline-flex",
          "grid",
          "inline-grid",
          "table",
          "other",
        ]),
        positioned: zero(["relative", "absolute", "fixed", "sticky"]),
        containers: [],
        spacing: { margin: [], padding: [], gap: [] },
        breakpoints: [{ feature: "min-width", width: "48em", conditions: 1 }],
      },
    };
    const version2 = await serve(200, JSON.stringify(laidOut));
    expect(await version2.client.getBlueprint("b")).toStrictEqual(laidOut);

    // Schema version 3 adds the design tokens.
    const tokenized = {
      ...laidOut,
      schemaVersion: 3,
      tokens: {
        colors: {
          text: [{ value: "#111827", elements: 3 }],
          background: [],
          border: [],
        },
        typography: [
          {
            fontFamily: "sans-serif",
            fontSize: "16px",
            fontWeight: "400",
            lineHeight: "24px",
            letterSpacing: "normal",
            elements: 3,
            usedBy: ["body"],
          },
        ],
        spacing: [{ value: "16px", uses: 2 }],
        radii: [],
        borderWidths: [],
        shadows: [],
        customProperties: [{ name: "--brand", value: "#2563eb" }],
      },
    };
    const version3 = await serve(200, JSON.stringify(tokenized));
    expect(await version3.client.getBlueprint("b")).toStrictEqual(tokenized);

    // Schema version 4 adds accessibility, null when the tree was not read.
    const unread = {
      ...tokenized,
      schemaVersion: 4,
      accessibility: null,
      limitations: ["accessibility_not_captured"],
    };
    const version4 = await serve(200, JSON.stringify(unread));
    expect(await version4.client.getBlueprint("b")).toStrictEqual(unread);

    // Schema version 5 adds the components, the structures a page repeats.
    const repeated = {
      ...unread,
      schemaVersion: 5,
      components: { found: 0, items: [] },
    };
    const version5 = await serve(200, JSON.stringify(repeated));
    expect(await version5.client.getBlueprint("b")).toStrictEqual(repeated);

    // Schema version 6 adds the states, null when they were not captured.
    const stateless = {
      ...repeated,
      schemaVersion: 6,
      states: null,
      limitations: ["accessibility_not_captured", "states_not_captured"],
    };
    const version6 = await serve(200, JSON.stringify(stateless));
    expect(await version6.client.getBlueprint("b")).toStrictEqual(stateless);

    // Schema version 7 adds the section a capture observes, null for the page.
    const sectioned = {
      ...stateless,
      schemaVersion: 7,
      target: { ...stateless.target, section: null },
    };
    const version7 = await serve(200, JSON.stringify(sectioned));
    expect(await version7.client.getBlueprint("b")).toStrictEqual(sectioned);

    // Schema version 8 adds the motion the rendered elements declare.
    const moving = {
      ...sectioned,
      schemaVersion: 8,
      motion: {
        transitions: {
          elements: 2,
          groups: [
            {
              element: "button",
              component: null,
              elements: 2,
              boxes: [
                { x: 0, y: 0, width: 80, height: 32 },
                { x: 96, y: 0, width: 80, height: 32 },
              ],
              transitions: [
                {
                  property: "color",
                  duration: 200,
                  delay: 0,
                  easing: "ease",
                },
              ],
            },
          ],
        },
        animations: { elements: 0, groups: [] },
        keyframes: [],
        running: null,
        durations: [{ milliseconds: 200, elements: 2 }],
        easings: [{ value: "ease", elements: 2 }],
        reducedMotion: { rules: 1 },
      },
      limitations: [
        "accessibility_not_captured",
        "states_not_captured",
        "running_animations_not_captured",
      ],
    };
    const version8 = await serve(200, JSON.stringify(moving));
    expect(await version8.client.getBlueprint("b")).toStrictEqual(moving);

    // Schema version 9 adds the requests the page made, null when not read.
    const none = { requests: 0, refused: 0, bytes: 0 };
    const networked = {
      ...moving,
      schemaVersion: 9,
      network: {
        requests: 1,
        bytes: 900,
        inline: 0,
        redirects: 0,
        types: {
          document: { requests: 1, refused: 0, bytes: 900 },
          stylesheet: none,
          script: none,
          image: none,
          font: none,
          media: none,
          fetch: none,
          xhr: none,
          websocket: none,
          other: none,
        },
        statuses: {
          "2xx": 1,
          "3xx": 0,
          "4xx": 0,
          "5xx": 0,
          other: 0,
          failed: 0,
          refused: 0,
          pending: 0,
        },
        protocols: { "http/1.1": 0, h2: 1, h3: 0, other: 0 },
        origins: [
          {
            origin: "https://app.example",
            firstParty: true,
            requests: 1,
            bytes: 900,
          },
        ],
        largest: [
          {
            type: "document",
            origin: "https://app.example",
            path: "/",
            mimeType: "text/html",
            status: 200,
            bytes: 900,
          },
        ],
      },
      limitations: [...moving.limitations, "network_truncated"],
    };
    const version9 = await serve(200, JSON.stringify(networked));
    expect(await version9.client.getBlueprint("b")).toStrictEqual(networked);
    const unreadNetwork = {
      ...networked,
      network: null,
      limitations: ["network_not_captured"],
    };
    const unreadVersion9 = await serve(200, JSON.stringify(unreadNetwork));
    expect(await unreadVersion9.client.getBlueprint("b")).toStrictEqual(
      unreadNetwork,
    );

    for (const invalid of [
      { ...blueprint, schemaVersion: 2 },
      { ...laidOut, schemaVersion: 1 },
      { ...laidOut, schemaVersion: 3 },
      { ...tokenized, schemaVersion: 2 },
      { ...tokenized, schemaVersion: 4 },
      { ...unread, schemaVersion: 3 },
      { ...unread, schemaVersion: 5 },
      { ...unread, accessibility: {} },
      { ...repeated, schemaVersion: 4 },
      { ...repeated, schemaVersion: 6 },
      { ...stateless, schemaVersion: 5 },
      { ...stateless, schemaVersion: 7 },
      { ...stateless, states: {} },
      { ...sectioned, schemaVersion: 8 },
      { ...sectioned, motion: moving.motion },
      { ...sectioned, limitations: moving.limitations },
      { ...moving, schemaVersion: 7 },
      { ...moving, motion: { ...moving.motion, keyframes: null } },
      {
        ...moving,
        motion: {
          ...moving.motion,
          durations: [{ milliseconds: 0, elements: 2 }],
        },
      },
      { ...moving, schemaVersion: 9 },
      { ...moving, limitations: networked.limitations },
      { ...networked, schemaVersion: 8 },
      { ...networked, network: { ...networked.network, requests: 2 } },
      { ...repeated, components: { found: 0 } },
      { ...repeated, components: { found: 0, items: [{}] } },
    ]) {
      const answered = await serve(200, JSON.stringify(invalid));
      expect(await failureOf(answered.client.getBlueprint("b"))).toBeInstanceOf(
        InvalidResponseError,
      );
    }
  });

  it("reads blueprints as Markdown, asking for it and checking what comes back", async () => {
    const seen: { url: string | undefined; accept: string | undefined }[] = [];
    let type = "text/markdown; charset=utf-8";
    const client = await serveWith((request, response) => {
      seen.push({ url: request.url, accept: request.headers.accept });
      response.writeHead(200, { "content-type": type });
      response.end("# Reference blueprint\n");
    });

    expect(await client.getBlueprintMarkdown("b/1")).toBe(
      "# Reference blueprint\n",
    );
    await client.getProjectBlueprintMarkdown("p/1", "s/1");
    await client.getProjectBlueprintMarkdown("p/1");
    await client.getProjectBlueprintMarkdown("p/1", undefined, "desktop");
    expect(seen).toStrictEqual([
      { url: "/api/v1/blueprints/b%2F1", accept: "text/markdown" },
      {
        url: "/api/v1/projects/p%2F1/blueprint?snapshotId=s%2F1",
        accept: "text/markdown",
      },
      { url: "/api/v1/projects/p%2F1/blueprint", accept: "text/markdown" },
      {
        url: "/api/v1/projects/p%2F1/blueprint?viewport=desktop",
        accept: "text/markdown",
      },
    ]);

    type = "application/json";
    expect(await failureOf(client.getBlueprintMarkdown("b"))).toBeInstanceOf(
      InvalidResponseError,
    );
    const missing = await serve(
      404,
      JSON.stringify({
        error: { code: "blueprint_not_found", message: "No." },
      }),
    );
    expect(
      await failureOf(missing.client.getBlueprintMarkdown("b")),
    ).toMatchObject({ status: 404, code: "blueprint_not_found" });
  });

  it("iterates a project's job events, however the stream is cut into chunks", async () => {
    const seen: { url: string | undefined; accept: string | undefined }[] = [];
    const client = await serveWith((request, response) => {
      seen.push({ url: request.url, accept: request.headers.accept });
      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
      });
      const event = `event: job\r\ndata: ${JSON.stringify(streamedJob)}\r\n\r\n`;
      // Cut between the carriage return and the line feed of a CRLF.
      const cut = event.indexOf("\r\n") + 1;
      response.write(": open\n\n");
      response.write(event.slice(0, cut));
      setTimeout(() => {
        response.write(event.slice(cut));
        response.write("event: other\ndata: {}\n\n: keep-alive\n\n");
        response.end(
          `event: job\ndata: ${JSON.stringify({ ...streamedJob, state: "completed" })}\n\n`,
        );
      }, 20);
    });

    let opened = 0;
    const jobs = await collect(
      client.jobEvents("p/1", {
        onOpen: () => {
          opened += 1;
        },
      }),
    );

    expect(jobs.map((job) => job.state)).toStrictEqual([
      "running",
      "completed",
    ]);
    expect(jobs[0]).toStrictEqual(streamedJob);
    expect(opened).toBe(1);
    expect(seen).toStrictEqual([
      { url: "/api/v1/events?projectId=p%2F1", accept: "text/event-stream" },
    ]);
  });

  it("refuses an event that is not a job, a stream that is not one, and an error body", async () => {
    const answer = (status: number, type: string, body: string) =>
      serveWith((_request, response) => {
        response.writeHead(status, { "content-type": type });
        response.end(body);
      });
    const eventStream = "text/event-stream";

    const leaking = await answer(
      200,
      eventStream,
      `event: job\ndata: ${JSON.stringify({ ...streamedJob, html: "<p>" })}\n\n`,
    );
    const garbled = await answer(200, eventStream, "event: job\ndata: {\n\n");
    const json = await answer(200, "application/json", "{}");
    const endless = await answer(200, eventStream, "x".repeat(1024 * 1024 + 1));
    const crowded = await answer(
      429,
      "application/json",
      JSON.stringify({
        error: { code: "too_many_streams", message: "Too many." },
      }),
    );

    let opened = 0;
    const onOpen = () => {
      opened += 1;
    };
    for (const client of [leaking, garbled, json, endless]) {
      expect(
        await failureOf(collect(client.jobEvents("p", { onOpen }))),
      ).toBeInstanceOf(InvalidResponseError);
    }
    // Only the streams that were event streams opened.
    expect(opened).toBe(3);
    expect(
      await failureOf(collect(crowded.jobEvents("p", { onOpen }))),
    ).toMatchObject({
      status: 429,
      code: "too_many_streams",
    });
  });

  it("stops reading when the loop is left or the signal aborts", async () => {
    const closed: Promise<void>[] = [];
    const client = await serveWith((_request, response) => {
      closed.push(
        new Promise((resolve) => {
          response.on("close", () => {
            resolve();
          });
        }),
      );
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`event: job\ndata: ${JSON.stringify(streamedJob)}\n\n`);
    });

    for await (const job of client.jobEvents("p")) {
      expect(job.id).toBe("j1");
      break;
    }
    const controller = new AbortController();
    const received: string[] = [];
    for await (const job of client.jobEvents("p", {
      signal: controller.signal,
    })) {
      received.push(job.id);
      controller.abort();
    }

    expect(received).toStrictEqual(["j1"]);
    await Promise.all(closed);
    expect(closed).toHaveLength(2);
  });

  it("reads the service status and refuses one that names a data directory", async () => {
    const status = {
      status: "ok",
      instanceId: "i",
      version: "1.0.0",
      schemaVersion: 7,
      capabilities: {
        scanProfiles: ["quick", "deep", "custom"],
        profileViewports: {
          quick: ["desktop"],
          deep: ["mobile", "tablet", "desktop"],
        },
        evidenceKinds: ["screenshot", "dom", "css"],
        blueprintSchemaVersions: [1, 2, 3, 4, 5, 6],
        viewports: ["mobile", "tablet", "desktop"],
        events: false,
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
        screenshotBytes: 1,
        domBytes: 1,
        cssBytes: 1,
        blueprintBytes: 1,
      },
      usage: {
        projects: 1,
        snapshots: 2,
        artifactFiles: 3,
        artifactBytes: 4,
        databaseBytes: 5,
      },
    };

    const read = await serve(200, JSON.stringify(status));
    expect(await read.client.serviceStatus()).toStrictEqual(status);
    expect(read.requests[0]?.url).toBe("/api/v1/service/status");

    const leaking = await serve(
      200,
      JSON.stringify({ ...status, dataDirectory: "/home/x" }),
    );
    expect(await failureOf(leaking.client.serviceStatus())).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("starts scans and reads, cancels and lists jobs with encoded identifiers", async () => {
    const job = {
      id: "j/1",
      projectId: "p/1",
      sessionId: "s/1",
      kind: "scan",
      profile: "custom",
      viewports: ["mobile", "1440x900"],
      section: ".card",
      state: "queued",
      stage: null,
      targetUrl: "https://a.example/app",
      createdAt: "2026-11-30T12:00:00.000Z",
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      limitations: [],
    };

    const started = await serve(202, JSON.stringify(job));
    expect(
      await started.client.scan({
        projectId: "p/1",
        sessionId: "s/1",
        url: "https://a.example/app?x=1",
        profile: "custom",
        viewports: ["1440x900", "mobile"],
        section: ".card",
      }),
    ).toStrictEqual(job);
    expect(started.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/scans",
    });
    expect(JSON.parse(started.requests[0]?.body ?? "")).toStrictEqual({
      projectId: "p/1",
      sessionId: "s/1",
      url: "https://a.example/app?x=1",
      profile: "custom",
      viewports: ["1440x900", "mobile"],
      section: ".card",
    });

    const got = await serve(200, JSON.stringify(job));
    await got.client.getJob("j/1");
    expect(got.requests[0]?.url).toBe("/api/v1/jobs/j%2F1");

    const cancelled = await serve(
      200,
      JSON.stringify({ ...job, state: "cancelled" }),
    );
    expect((await cancelled.client.cancelJob("j/1")).state).toBe("cancelled");
    expect(cancelled.requests[0]).toMatchObject({
      method: "POST",
      url: "/api/v1/jobs/j%2F1/cancel",
    });

    const listed = await serve(200, JSON.stringify({ jobs: [job] }));
    expect(await listed.client.listJobs("p/1")).toStrictEqual({ jobs: [job] });
    expect(listed.requests[0]?.url).toBe("/api/v1/projects/p%2F1/jobs");

    const leaking = await serve(200, JSON.stringify({ ...job, html: "<p>" }));
    expect(await failureOf(leaking.client.getJob("j"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("reads evidence content as bytes with its media type, and reports an error body", async () => {
    const content = await serve(200, "<p>x</p>");
    const read = await content.client.getEvidenceContent("e/1");
    expect(new TextDecoder().decode(read.content)).toBe("<p>x</p>");
    expect(read.mediaType).toBe("application/json");
    expect(content.requests[0]?.url).toBe("/api/v1/evidence/e%2F1/content");

    const missing = await serve(
      404,
      JSON.stringify({ error: { code: "evidence_not_found", message: "No." } }),
    );
    const error = await failureOf(missing.client.getEvidenceContent("e"));
    expect(error).toBeInstanceOf(VelltricApiError);
    expect(error).toHaveProperty("code", "evidence_not_found");

    const broken = await serve(500, "not json");
    expect(
      await failureOf(broken.client.getEvidenceContent("e")),
    ).toBeInstanceOf(InvalidResponseError);
  });

  it("refuses a snapshot with an evidence digest that is not one", async () => {
    const { client } = await serve(
      200,
      JSON.stringify({
        id: "e",
        snapshotId: "s",
        projectId: "p",
        kind: "dom",
        mediaType: "text/html",
        byteSize: 1,
        sha256: "../etc/passwd",
      }),
    );

    expect(await failureOf(client.getEvidence("e"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("deletes projects and snapshots with encoded identifiers, expecting 204", async () => {
    const project = await serve(204, "");
    await project.client.deleteProject("p/1");
    expect(project.requests[0]).toMatchObject({
      method: "DELETE",
      url: "/api/v1/projects/p%2F1",
    });

    const snapshot = await serve(204, "");
    await snapshot.client.deleteSnapshot("s/1");
    expect(snapshot.requests[0]).toMatchObject({
      method: "DELETE",
      url: "/api/v1/snapshots/s%2F1",
    });

    const inUse = await serve(
      409,
      JSON.stringify({
        error: { code: "project_in_use", message: "In use." },
      }),
    );
    expect(await failureOf(inUse.client.deleteProject("p"))).toHaveProperty(
      "code",
      "project_in_use",
    );
    const answered = await serve(200, JSON.stringify({ deleted: true }));
    expect(await failureOf(answered.client.deleteSnapshot("s"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("refuses a revocation answered with anything but 204", async () => {
    const { client } = await serve(200, JSON.stringify({ revoked: true }));

    expect(await failureOf(client.revokeScopeGrant("p", "g"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("refuses a 204 answer to a request that expects a body", async () => {
    const { client } = await serve(204, "");

    expect(await failureOf(client.listScopeGrants("p"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("refuses a decision that allows without addresses", async () => {
    const { client } = await serve(
      200,
      JSON.stringify({ allowed: true, reason: "granted" }),
    );

    expect(await failureOf(client.checkScope("p", "u"))).toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("rejects a reference body with an unknown role", async () => {
    const { client } = await serve(
      201,
      JSON.stringify({
        id: "r1",
        projectId: "p",
        role: "secondary",
        url: "https://a.example/",
      }),
    );

    expect(
      await failureOf(
        client.addReference("p", {
          url: "https://a.example/",
          role: "primary",
        }),
      ),
    ).toBeInstanceOf(InvalidResponseError);
  });

  it.each([400, 401, 403, 404, 409, 413, 415, 431, 500])(
    "turns a %i error body into VelltricApiError",
    async (status) => {
      const { client } = await serve(
        status,
        JSON.stringify({
          error: {
            code: "some_code",
            message: "Some message.",
            details: { a: 1 },
          },
        }),
      );

      const error = await failureOf(client.listProjects());

      expect(error).toBeInstanceOf(VelltricApiError);
      expect(error).toMatchObject({
        status,
        code: "some_code",
        message: "Some message.",
        details: { a: 1 },
      });
    },
  );

  it.each([
    [
      "a success body that breaks the contract",
      200,
      JSON.stringify({ projects: "x" }),
    ],
    [
      "an error body that breaks the contract",
      404,
      JSON.stringify({ message: "x" }),
    ],
    ["a body that is not JSON", 200, "not json"],
  ])("rejects %s", async (_description, status, body) => {
    const { client } = await serve(status, body);

    const error = await failureOf(client.listProjects());

    expect(error).toBeInstanceOf(InvalidResponseError);
    expect(error).toHaveProperty("status", status);
  });

  it("reports an unreachable daemon without the token", async () => {
    const { port } = await serve(200, "{}");
    await new Promise((resolve) => servers.splice(0)[0]?.close(resolve));
    const client = new VelltricClient({
      baseUrl: `http://127.0.0.1:${String(port)}/api/v1`,
      token,
    });

    const error = await failureOf(client.listProjects());

    expect(error).toBeInstanceOf(DaemonUnreachableError);
    expect(String(error)).not.toContain(token);
  });

  it.each(["", "with space", "line\nbreak"])(
    "refuses the token %j without repeating it",
    (value) => {
      const create = () =>
        new VelltricClient({
          baseUrl: "http://127.0.0.1:1/api/v1",
          token: value,
        });

      expect(create).toThrow(TypeError);
      expect(create).toThrow(
        "The token is empty or contains characters that are not allowed in an HTTP header.",
      );
    },
  );

  it("never puts the token in an error message", async () => {
    const { client } = await serve(
      401,
      JSON.stringify({
        error: {
          code: "unauthorized",
          message: "A valid bearer token is required.",
        },
      }),
    );

    const error = await failureOf(client.listProjects());

    expect(String(error)).not.toContain(token);
  });
});
