import {
  type BrowserSession,
  BrowserUnavailableError,
  type HostResolver,
  type ScopeGate,
  NavigationBlockedError,
  NavigationFailedError,
  ProjectId,
  type ProjectStore,
  type ScopeGrantStore,
  SessionManager,
  type SessionView,
  createProject,
  grantScope,
  revokeScopeGrant,
} from "@velltric/core";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import { RandomUuidV7ProjectIdSource } from "../workspace/random-uuid-v7-project-id-source.js";
import { RandomUuidV7ScopeGrantIdSource } from "../workspace/random-uuid-v7-scope-grant-id-source.js";
import { SqliteWorkspaceDatabase } from "../workspace/sqlite-workspace-database.js";
import { WhatwgUrlParser } from "../workspace/whatwg-url-parser.js";
import { launchFailure, PlaywrightBrowser } from "./playwright-browser.js";
import { RandomUuidV7CaptureIdSource } from "./random-uuid-v7-capture-id-source.js";
import { RandomUuidV7SessionIdSource } from "./random-uuid-v7-session-id-source.js";

// These tests start Playwright's Chromium, which must be installed (see the
// package README). They talk only to a site on 127.0.0.1.

const closers: (() => unknown)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) {
    await close();
  }
});

const page = `<!doctype html><title>t</title>
<img src="http://other.invalid/pixel.png">
<img src="/outside.png">
<img src="/app/inside.png">
<script>
  fetch("http://169.254.169.254/latest").catch(() => {});
  try { new WebSocket("ws://socket.invalid/s"); } catch {}
  window.open("/app/popup");
</script>`;

/** Pages whose requests are redirected outside `/app`, in every way a page can. */
const hops = `<!doctype html><title>t</title>
<iframe src="/app/frame-redir"></iframe>
<script>
  fetch("/app/fetch-redir").catch(() => {});
  new Worker("/app/worker.js");
</script>`;

const sockets = (
  origin: string,
  other: string,
) => `<!doctype html><title>t</title>
<script>
  for (const url of ["${origin.replace("http", "ws")}/app/ws", "${origin.replace("http", "ws")}/admin/ws", "${other.replace("http", "ws")}/app/ws"]) {
    try { new WebSocket(url); } catch {}
  }
</script>`;

const noisy = (other: string) => `<!doctype html><title>t</title>
<script>
  setInterval(() => {
    try { new WebSocket("${other.replace("http", "ws")}/app/ws"); } catch {}
  }, 10);
</script>`;

const sharedWorker = `<!doctype html><title>t</title>
<script>fetch("/app/shared-" + typeof SharedWorker).catch(() => {});</script>`;

const longSocket = (origin: string) => `<!doctype html><title>t</title>
<script>window.socket = new WebSocket("${origin.replace("http", "ws")}/app/live");</script>`;

/**
 * A page with a WebSocket the scope covers and one it refuses, and an image
 * the guard refuses.
 */
const netSockets = (origin: string) => `<!doctype html><title>t</title>
<img src="/app/denied.png">
<script>
  window.live = new WebSocket("${origin.replace("http", "ws")}/app/live");
  try { new WebSocket("${origin.replace("http", "ws")}/admin/ws"); } catch {}
</script>`;

const popup = `<!doctype html><title>t</title>
<script>window.open("/app/popup-content");</script>`;

/**
 * A page whose first refused requests all share one origin, then one of
 * another origin: duplicates must not crowd it out of the list.
 */
const crowded = `<!doctype html><title>t</title>
${Array.from({ length: 15 }, (_, index) => `<img src="http://other.invalid/p${String(index)}.png">`).join("\n")}
<img src="/outside.png">`;

const popupContent = `<!doctype html><title>t</title>
<script>setTimeout(() => fetch("/app/popup-alive").catch(() => {}), 300);</script>`;

/**
 * A site on 127.0.0.1 that records every path it serves, and the paths of the
 * WebSocket upgrades it receives. `other` is the origin of another site, for
 * pages that reach out to it.
 */
async function site(other = "http://127.0.0.1:9"): Promise<{
  origin: string;
  hits: string[];
  upgrades: string[];
  liveClosed: string[];
}> {
  const hits: string[] = [];
  const upgrades: string[] = [];
  const liveClosed: string[] = [];
  let origin = "";
  const server: Server = createServer((request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    hits.push(path);
    const redirects: Record<string, string> = {
      "/app/to-other": "http://other.invalid/app",
      "/app/to-outside": "/admin",
      "/app/to-inside": "/app/page",
      "/app/to-metadata": "http://169.254.169.254/latest",
      "/app/frame-redir": "/admin/frame",
      "/app/fetch-redir": "/admin/secret",
      "/app/worker-redir": "/admin/worker",
    };
    const location = redirects[path];
    if (location !== undefined) {
      response.writeHead(302, { location });
      response.end();
      return;
    }
    if (path === "/app/slow") {
      return; // never answers
    }
    if (path === "/app/worker.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end('fetch("/app/worker-redir").catch(() => {});');
      return;
    }
    if (path === "/app/fake-refusal") {
      response.writeHead(200, {
        "content-type": "text/html",
        "x-velltric-blocked": "private_destination_not_granted",
        "x-velltric-unreachable": "1",
      });
      response.end("ok");
      return;
    }
    const pages: Record<string, string> = {
      "/app/page": page,
      "/app/hops": hops,
      "/app/sockets": sockets(origin, other),
      "/app/popup": popup,
      "/app/noisy": noisy(other),
      "/app/shared": sharedWorker,
      "/app/long-socket": longSocket(origin),
      "/app/net-sockets": netSockets(origin),
      "/app/popup-content": popupContent,
      "/app/crowded": crowded,
    };
    response.writeHead(200, { "content-type": "text/html" });
    response.end(pages[path] ?? "ok");
  });
  server.on("upgrade", (request, socket) => {
    upgrades.push(request.url ?? "");
    if (request.url !== "/app/live") {
      socket.destroy();
      return;
    }
    // Accept the WebSocket and keep it open until either side closes it.
    const accept = createHash("sha1")
      .update(
        `${String(request.headers["sec-websocket-key"])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
      )
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.on("error", () => socket.destroy());
    // The WebSocket ends with a close frame (opcode 8) from the browser, or
    // with the connection itself ending; upgraded sockets stay half open, so
    // the latter shows as "end".
    let ended = false;
    const end = () => {
      if (!ended) {
        ended = true;
        liveClosed.push(request.url ?? "");
      }
      socket.destroy();
    };
    socket.on("data", (chunk: Buffer) => {
      if (((chunk[0] ?? 0) & 0x0f) === 8) {
        end();
      }
    });
    socket.once("end", end);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  const port =
    typeof address === "object" && address !== null ? address.port : 0;
  origin = `http://127.0.0.1:${String(port)}`;
  return { origin, hits, upgrades, liveClosed };
}

/** A port on 127.0.0.1 where nothing listens. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return typeof address === "object" && address !== null ? address.port : 0;
}

function setup(options: { navigationTimeout?: number } = {}) {
  const database = SqliteWorkspaceDatabase.open(":memory:");
  closers.push(() => {
    database.close();
  });
  const dns: Record<string, string[]> = {};
  const hostResolver: HostResolver = {
    resolve: (host) => Promise.resolve(dns[host] ?? []),
  };
  const scope = {
    projectStore: database.projects as ProjectStore,
    scopeGrantStore: database.scopeGrants as ScopeGrantStore,
    urlParser: new WhatwgUrlParser(),
    hostResolver,
  };
  const manager = new SessionManager({
    ...scope,
    browser: new PlaywrightBrowser(options),
    sessionIdSource: new RandomUuidV7SessionIdSource(),
    clock: { now: () => Date.now() },
    // Captures are tested in capture.test.ts; these tests only navigate.
    artifactStore: {
      publish: () => Promise.reject(new Error("unused")),
      read: () => Promise.reject(new Error("unused")),
      release: () => Promise.reject(new Error("unused")),
      sweep: () => Promise.reject(new Error("unused")),
      usage: () => Promise.reject(new Error("unused")),
    },
    snapshotStore: database.snapshots,
    captureIdSource: new RandomUuidV7CaptureIdSource(),
    referenceStore: database.references,
    producer: { name: "velltric", version: "0.0.0-test" },
  });
  closers.push(() => manager.closeAll());
  const project = createProject(
    new RandomUuidV7ProjectIdSource(),
    database.projects,
    "Site",
  );
  const otherProject = createProject(
    new RandomUuidV7ProjectIdSource(),
    database.projects,
    "Other",
  );
  const grant = (origin: string, pathPrefix = "/") =>
    grantScope(
      { ...scope, scopeGrantIdSource: new RandomUuidV7ScopeGrantIdSource() },
      { projectId: project.id, origin, pathPrefix, allowPrivateNetwork: true },
    );
  return { manager, project, otherProject, grant, dns, scope };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection.");
}

describe("PlaywrightBrowser behind its network guard", () => {
  it("loads a page in scope and blocks every request outside it", async () => {
    const target = await site();
    const { manager, project, grant } = setup();
    await grant(target.origin, "/app");
    const session: SessionView = await manager.open(project.id);

    const result = await manager.navigate(
      session.id,
      `${target.origin}/app/page?token=x`,
    );

    expect(result).toMatchObject({
      url: `${target.origin}/app/page`,
      status: 200,
      redirected: false,
    });
    expect(result.blockedRequests).toBeGreaterThanOrEqual(3);
    // The origins refused, never their paths. The two images are refused
    // before "load": the other host, and the page's own origin for
    // /outside.png. The script's fetch may come after it.
    expect(result.blockedOrigins).toEqual(
      expect.arrayContaining(["http://other.invalid", target.origin]),
    );
    for (const origin of result.blockedOrigins) {
      expect([
        "http://other.invalid",
        target.origin,
        "http://169.254.169.254",
      ]).toContain(origin);
    }
    expect(target.hits).toContain("/app/inside.png");
    expect(target.hits).not.toContain("/outside.png");
  }, 60_000);

  it("lists each refused origin once, for the current navigation only", async () => {
    const target = await site();
    const { manager, project, grant } = setup();
    await grant(target.origin, "/app");
    const session: SessionView = await manager.open(project.id);

    const crowdedPage = await manager.navigate(
      session.id,
      `${target.origin}/app/crowded`,
    );
    const quiet = await manager.navigate(
      session.id,
      `${target.origin}/app/quiet`,
    );

    expect(crowdedPage.blockedRequests).toBeGreaterThanOrEqual(16);
    expect([...crowdedPage.blockedOrigins].sort()).toStrictEqual(
      ["http://other.invalid", target.origin].sort(),
    );
    // A page that requests nothing outside the scope lists nothing.
    expect(quiet.blockedOrigins).toStrictEqual([]);
  }, 60_000);

  it.each([
    ["to another origin", "/app/to-other"],
    ["to a path outside the prefix", "/app/to-outside"],
    ["to the metadata address", "/app/to-metadata"],
  ])(
    "blocks a redirect %s",
    async (_description, path) => {
      const target = await site();
      const { manager, project, grant } = setup();
      await grant(target.origin, "/app");
      const session = await manager.open(project.id);

      const error = await rejection(
        manager.navigate(session.id, `${target.origin}${path}`),
      );

      expect(error).toBeInstanceOf(NavigationBlockedError);
      expect(target.hits).not.toContain("/admin");
    },
    60_000,
  );

  it("follows a redirect within the scope", async () => {
    const target = await site();
    const { manager, project, grant } = setup();
    await grant(target.origin, "/app");
    const session = await manager.open(project.id);

    expect(
      await manager.navigate(session.id, `${target.origin}/app/to-inside`),
    ).toMatchObject({
      url: `${target.origin}/app/page`,
      redirected: true,
      status: 200,
    });
  }, 60_000);

  it("blocks a navigation outside the scope before the browser requests it", async () => {
    const target = await site();
    const { manager, project, grant } = setup();
    await grant(target.origin, "/app");
    const session = await manager.open(project.id);

    for (const url of [`${target.origin}/admin`, "http://169.254.169.254/"]) {
      expect(await rejection(manager.navigate(session.id, url))).toBeInstanceOf(
        NavigationBlockedError,
      );
    }
    expect(target.hits).toStrictEqual([]);
  }, 60_000);

  it("connects a granted name only to its checked address, and follows revocation", async () => {
    const target = await site();
    const { manager, project, grant, dns, scope } = setup();
    const port = new URL(target.origin).port;
    const created = await (async () => {
      dns["app.invalid"] = ["127.0.0.1"];
      return grant(`http://app.invalid:${port}`);
    })();
    const session = await manager.open(project.id);

    // The name exists only in the scripted resolver, so the page can only be
    // reached through the address the guard was given.
    expect(
      await manager.navigate(
        session.id,
        `http://app.invalid:${port}/app/to-inside`,
      ),
    ).toMatchObject({ status: 200, redirected: true });

    dns["app.invalid"] = ["169.254.169.254"];
    expect(
      await rejection(
        manager.navigate(session.id, `http://app.invalid:${port}/`),
      ),
    ).toHaveProperty("reason", "always_denied_destination");

    dns["app.invalid"] = ["127.0.0.1"];
    revokeScopeGrant(scope, { projectId: project.id, grantId: created.id });
    expect(
      await rejection(
        manager.navigate(session.id, `http://app.invalid:${port}/`),
      ),
    ).toHaveProperty("reason", "no_matching_grant");
  }, 60_000);

  it("reports a page that does not load in time as a failure", async () => {
    const target = await site();
    const { manager, project, grant } = setup({
      navigationTimeout: 1_500,
    });
    await grant(target.origin, "/app");
    const session = await manager.open(project.id);

    expect(
      await rejection(
        manager.navigate(session.id, `${target.origin}/app/slow`),
      ),
    ).toBeInstanceOf(NavigationFailedError);
  }, 60_000);

  it("keeps sessions of different projects apart", async () => {
    const target = await site();
    const { manager, project, otherProject, grant } = setup();
    await grant(target.origin, "/app");
    const granted = await manager.open(project.id);
    const ungranted = await manager.open(otherProject.id);

    expect(manager.list(project.id).map((s) => s.id.value)).toStrictEqual([
      granted.id.value,
    ]);
    expect(
      manager
        .list(ProjectId.from(otherProject.id.value))
        .map((s) => s.id.value),
    ).toStrictEqual([ungranted.id.value]);
    expect(
      await manager.navigate(granted.id, `${target.origin}/app/x`),
    ).toMatchObject({ status: 200 });
    expect(
      await rejection(manager.navigate(ungranted.id, `${target.origin}/app/x`)),
    ).toHaveProperty("reason", "no_matching_grant");
    expect(target.hits).toStrictEqual(["/app/x"]);
  }, 60_000);
});

const inApp = (url: string) => {
  const path = new URL(url).pathname;
  return path === "/app" || path.startsWith("/app/");
};

describe("PlaywrightBrowser, each barrier on its own", () => {
  /** Opens a browser whose gate allows `allowed` paths on the network and covers `covered` paths. */
  async function browserWith(rules: {
    network: (url: string) => boolean;
    covered: (url: string) => boolean;
    tunnels?: (authority: string) => boolean;
    /** Milliseconds the decision on a tunnel to this authority takes. */
    slowTunnels?: (authority: string) => number;
  }): Promise<BrowserSession> {
    const gate: ScopeGate = {
      checkUrl: (url) =>
        Promise.resolve(
          rules.network(url)
            ? { allowed: true, reason: "granted", addresses: ["127.0.0.1"] }
            : { allowed: false, reason: "no_matching_grant" },
        ),
      checkConnection: async (host, port) => {
        const authority = `${host}:${String(port)}`;
        const delay = rules.slowTunnels?.(authority) ?? 0;
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        return rules.tunnels?.(authority) === true
          ? { allowed: true, reason: "granted", addresses: ["127.0.0.1"] }
          : { allowed: false, reason: "no_matching_grant" };
      },
      covers: rules.covered,
    };
    const session = await new PlaywrightBrowser().open({ gate });
    closers.push(() => session.close());
    return session;
  }

  it("aborts a request outside the prefixes even when the network would allow it", async () => {
    const target = await site();
    const session = await browserWith({
      network: () => true,
      covered: (url) => !url.endsWith("/outside.png"),
    });

    const outcome = await session.navigate(`${target.origin}/app/page`);

    expect(outcome).toMatchObject({ kind: "loaded", status: 200 });
    expect(outcome.blockedRequests).toBeGreaterThanOrEqual(1);
    expect(target.hits).toContain("/app/inside.png");
    expect(target.hits).not.toContain("/outside.png");
  }, 60_000);

  it("sends loopback through the guard even when Playwright is told not to", async () => {
    const target = await site();
    const variable = "PLAYWRIGHT_DISABLE_FORCED_CHROMIUM_PROXIED_LOOPBACK";
    const previous = process.env[variable];
    process.env[variable] = "1";
    try {
      const session = await browserWith({
        network: (url) => !url.includes("/admin"),
        covered: () => true,
      });

      const outcome = await session.navigate(`${target.origin}/admin`);

      expect(outcome).toMatchObject({
        kind: "blocked",
        reason: "no_matching_grant",
      });
      expect(target.hits).not.toContain("/admin");
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, variable);
      } else {
        process.env[variable] = previous;
      }
    }
  }, 60_000);

  it("refuses redirects outside the prefixes of subresources, frames, workers and the page, as inside TLS", async () => {
    const target = await site();
    // The network allows the whole origin, as the guard does for an HTTPS
    // tunnel; only the redirect check can stop the hops.
    const session = await browserWith({ network: () => true, covered: inApp });

    const loaded = await session.navigate(`${target.origin}/app/hops`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const redirected = await session.navigate(
      `${target.origin}/app/to-outside`,
    );

    expect(loaded).toMatchObject({ kind: "loaded", status: 200 });
    // The frame's hop is part of the load event; the fetch and the worker may
    // run after it, so only the hits below show that they were held too.
    expect(loaded.blockedRequests).toBeGreaterThanOrEqual(1);
    expect(redirected).toMatchObject({
      kind: "blocked",
      reason: "no_matching_grant",
    });
    expect(target.hits).toEqual(
      expect.arrayContaining([
        "/app/frame-redir",
        "/app/fetch-redir",
        "/app/to-outside",
      ]),
    );
    expect(target.hits.filter((hit) => hit.startsWith("/admin"))).toStrictEqual(
      [],
    );
  }, 60_000);

  it("refuses WebSockets outside the prefixes and to origins the guard refuses", async () => {
    const other = await site();
    const target = await site(other.origin);
    const authority = new URL(target.origin).host;
    const session = await browserWith({
      network: () => true,
      covered: inApp,
      tunnels: (requested) => requested === authority,
    });

    await session.navigate(`${target.origin}/app/sockets`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    expect(target.upgrades).toStrictEqual(["/app/ws"]);
    expect(other.upgrades).toStrictEqual([]);
  }, 60_000);

  it("logs the tab's requests from each navigation, WebSockets included, and none once it is cleared", async () => {
    const target = await site();
    const authority = new URL(target.origin).host;
    // A WebSocket reaches its server through a tunnel of the guard.
    const session = await browserWith({
      network: (url) => !url.endsWith("/denied.png"),
      covered: inApp,
      tunnels: (requested) => requested === authority,
    });

    await session.navigate(`${target.origin}/app/net-sockets`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const { network } = await session.capture();

    expect(network?.truncated).toBe(false);
    // The WebSockets come in the order the checks answer them.
    expect(
      network?.requests
        .map((request) => [
          request.url.replace(target.origin, ""),
          request.type,
          request.outcome,
          request.status,
        ])
        .toSorted(),
    ).toEqual([
      ["/admin/ws", "WebSocket", "refused", null],
      ["/app/denied.png", "Image", "refused", 403],
      ["/app/live", "WebSocket", "finished", 101],
      ["/app/net-sockets", "Document", "finished", 200],
    ]);
    expect(target.hits).not.toContain("/app/denied.png");

    await session.clear();
    expect((await session.capture()).network).toBeUndefined();
  }, 60_000);

  it("closes any page other than the session's tab", async () => {
    const target = await site();
    const session = await browserWith({
      network: () => true,
      covered: () => true,
    });

    await session.navigate(`${target.origin}/app/popup`);
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    expect(target.hits).not.toContain("/app/popup-alive");
  }, 60_000);

  it("reports an unreachable granted address as a failure", async () => {
    const port = await closedPort();
    const session = await browserWith({
      network: () => true,
      covered: () => true,
    });

    expect(
      await session.navigate(`http://127.0.0.1:${String(port)}/app`),
    ).toMatchObject({
      kind: "failed",
    });
  }, 60_000);

  it("ignores refusal headers a site sends itself", async () => {
    const target = await site();
    const session = await browserWith({
      network: () => true,
      covered: () => true,
    });

    expect(
      await session.navigate(`${target.origin}/app/fake-refusal`),
    ).toMatchObject({
      kind: "loaded",
      status: 200,
    });
  }, 60_000);

  it("does not blame a failure on a tunnel refused for another origin", async () => {
    const other = await site();
    const target = await site(other.origin);
    const port = await closedPort();
    const own = new URL(target.origin).host;
    const unreachable = `127.0.0.1:${String(port)}`;
    const session = await browserWith({
      network: () => true,
      covered: () => true,
      tunnels: (requested) => requested === own || requested === unreachable,
      slowTunnels: (requested) => (requested === unreachable ? 1_000 : 0),
    });

    // The page keeps opening WebSockets to an origin the guard refuses while
    // the next navigation fails on an unreachable, allowed address.
    await session.navigate(`${target.origin}/app/noisy`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const outcome = await session.navigate(`https://${unreachable}/app`);

    expect(outcome).toMatchObject({ kind: "failed" });
  }, 60_000);

  it("closes an open WebSocket once its origin is no longer allowed", async () => {
    const target = await site();
    const authority = new URL(target.origin).host;
    let allowed = true;
    const session = await browserWith({
      network: () => true,
      covered: inApp,
      tunnels: (requested) => allowed && requested === authority,
    });

    await session.navigate(`${target.origin}/app/long-socket`);
    for (
      let wait = 0;
      wait < 50 && !target.upgrades.includes("/app/live");
      wait += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(target.upgrades).toContain("/app/live");
    await session.revalidate();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(target.liveClosed).toStrictEqual([]);

    allowed = false;
    await session.revalidate();
    for (let wait = 0; wait < 40 && target.liveClosed.length === 0; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(target.liveClosed).toStrictEqual(["/app/live"]);
  }, 60_000);

  it("offers pages no shared workers", async () => {
    const target = await site();
    const session = await browserWith({
      network: () => true,
      covered: () => true,
    });

    await session.navigate(`${target.origin}/app/shared`);
    for (
      let wait = 0;
      wait < 20 && !target.hits.some((hit) => hit.startsWith("/app/shared-"));
      wait += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(target.hits).toContain("/app/shared-undefined");
  }, 60_000);

  it("clears the page when a revoked prefix still has a WebSocket open", async () => {
    const target = await site();
    const authority = new URL(target.origin).host;
    let covered = inApp;
    const session = await browserWith({
      network: () => true,
      covered: (url) => covered(url),
      tunnels: (requested) => requested === authority,
    });

    await session.navigate(`${target.origin}/app/long-socket`);
    for (
      let wait = 0;
      wait < 50 && !target.upgrades.includes("/app/live");
      wait += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(target.upgrades).toContain("/app/live");

    // The origin and the page stay allowed, so the guard keeps the tunnel;
    // only the path of the WebSocket was revoked.
    covered = (url) =>
      inApp(url) && !new URL(url).pathname.startsWith("/app/live");
    await session.revalidate();
    for (let wait = 0; wait < 40 && target.liveClosed.length === 0; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(target.liveClosed).toStrictEqual(["/app/live"]);
  }, 60_000);
});

describe("launchFailure", () => {
  it.each([
    [
      "a missing browser",
      "browserType.launch: Executable doesn't exist at /somewhere/chrome-headless-shell",
      "No browser is installed for Velltric. Install it with: pnpm --filter @velltric/infrastructure exec playwright-core install chromium --only-shell",
    ],
    [
      "an unavailable sandbox",
      "browserType.launch: Target page, context or browser has been closed\n[pid=1][err] No usable sandbox! If you are running on Ubuntu 23.10+",
      "The browser's sandbox is not available on this system",
    ],
  ])(
    "explains %s without the browser's own output",
    (_description, message, expected) => {
      const failure = launchFailure(new Error(message));

      expect(failure).toBeInstanceOf(BrowserUnavailableError);
      expect(failure.message).toContain(expected);
      expect(failure.message).not.toContain("/somewhere");
      expect(failure.message).not.toContain("pid=");
    },
  );

  it("returns any other failure as it is", () => {
    const other = new Error("something else");

    expect(launchFailure(other)).toBe(other);
    expect(launchFailure("text")).toBeInstanceOf(Error);
  });
});
