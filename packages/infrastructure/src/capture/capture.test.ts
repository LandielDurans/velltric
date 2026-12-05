import {
  CaptureNotInScopeError,
  createProject,
  grantScope,
  type HostResolver,
  namedViewports,
  readEvidence,
  revokeScopeGrant,
  SessionManager,
  viewportLabel,
} from "@velltric/core";
import { mkdtempSync, rmSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { RandomUuidV7ProjectIdSource } from "../workspace/random-uuid-v7-project-id-source.js";
import { RandomUuidV7ScopeGrantIdSource } from "../workspace/random-uuid-v7-scope-grant-id-source.js";
import { SqliteWorkspaceDatabase } from "../workspace/sqlite-workspace-database.js";
import { WhatwgUrlParser } from "../workspace/whatwg-url-parser.js";
import { FileArtifactStore } from "./file-artifact-store.js";
import { PlaywrightBrowser } from "./playwright-browser.js";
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

/** Every kind of secret a page can carry, and some content worth keeping. */
const secrets = `<!doctype html>
<html><head>
<title>Visible title</title>
<meta name="csrf-token" content="csrf-secret-value">
<meta name="description" content="Write to owner@example.com">
<link rel="stylesheet" href="/app/site.css?token=css-link-secret">
<style>body { background: url("/app/bg.png?session=style-secret") } /* style comment secret */</style>
<script>window.config = { apiKey: "inline-script-secret" };</script>
</head><body>
<!-- comment secret -->
<p class="greeting" onclick="steal('handler-secret')">Hello visitor, mail owner@example.com</p>
<a href="https://user:password-secret@127.0.0.1/app/next?query=query-secret#fragment-secret">Next</a>
<form action="/app/send?form=form-secret"><input name="email" value="typed-secret"><input type="password" value="password-value-secret"><textarea>textarea-secret</textarea><input type="submit" value="Send"></form>
<div data-api-key="attribute-secret" title="Token 0123456789abcdef0123456789abcdef">Hex in title</div>
<img src="data:image/png;base64,AAAA" alt="inline image">
<iframe src="/app/frame"></iframe>
<canvas width="10" height="10"></canvas>
<div id="host"></div>
<details><summary>More</summary>details</details>
<meta http-equiv="refresh" content="30; url=/leak-refresh?secret=refresh">
<svg width="10" height="10"><rect width="10" height="10" fill="url(/leak-fill?secret=fill#x)" filter="u\\72l(/leak-filter?secret=filter)"/><style>rect { stroke: u&#114;l(/leak-entity?secret=entity) }</style></svg>
<style>--a:"x\f;background-image:url(/leak-formfeed?secret=formfeed);--b:"</style>
<style>p { --c:\\";background-image:url(/leak-escaped?secret=escaped);--d:" }</style>
<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<style>.shadow-only { color: green }</style><b>shadow-secret</b>";</script>
</body></html>`;

/** A page with known structure and styles. */
const styled = `<!doctype html>
<html lang="pt-BR"><head><title>Styled page</title>
<style>
body { margin: 0; color: rgb(20, 20, 20); background: rgb(250, 250, 250); font: 16px/1.5 Georgia, serif }
h1 { color: rgb(200, 0, 0); font-size: 32px; font-weight: 700 }
a { color: rgb(0, 0, 238) }
button { font: 600 14px Arial, sans-serif; color: rgb(255, 255, 255); background: rgb(0, 100, 0) }
.hidden { display: none }
</style></head><body>
<header><nav><a href="/app/docs?page=2">Docs</a> <a href="https://elsewhere.example/">Out</a> <a href="mailto:team@example.com">Mail</a></nav></header>
<main><h1>Main title</h1><h2>Section</h2><p class="hidden">Not rendered</p>
<img src="/app/x.png" alt="x"><img src="/app/y.png">
<form><input type="email"><input type="checkbox"><select><option>1</option></select><button>Go</button></form></main>
</body></html>`;

const tall = `<!doctype html><html><body style="margin:0"><div style="height:20000px;background:linear-gradient(#fff,#000)">tall</div></body></html>`;

/** A page whose heading and layout change with the width it renders at. */
const responsive = `<!doctype html><title>Responsive</title>
<style>
  h1 { font-size: 40px }
  .wide { display: block }
  @media (max-width: 900px) { h1 { font-size: 28px } }
  @media (max-width: 500px) { h1 { font-size: 20px } .wide { display: none } }
</style>
<h1>Title</h1><nav class="wide"><a href="/app/a">A</a></nav>`;

/** A page whose script never yields once loaded. */
const spinning = `<!doctype html><title>Spin</title>
<script>addEventListener("load", () => setTimeout(() => { for (;;) {} }, 0));</script>`;

async function site(): Promise<string> {
  const server: Server = createServer((request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    if (path === "/app/site.css") {
      response.writeHead(200, { "content-type": "text/css" });
      response.end(
        "p { color: red } /* sheet comment secret */ div { background: url(/app/x.png?k=sheet-url-secret) }",
      );
      return;
    }
    if (path === "/app/frame") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<style>p { color: blue }</style><p>frame-secret</p>");
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      path === "/app/tall"
        ? tall
        : path === "/app/styled"
          ? styled
          : path === "/app/responsive"
            ? responsive
            : path === "/app/spin"
              ? spinning
              : secrets,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  const port =
    typeof address === "object" && address !== null ? address.port : 0;
  return `http://127.0.0.1:${String(port)}`;
}

async function setup(
  browserOptions: ConstructorParameters<typeof PlaywrightBrowser>[0] = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "velltric-capture-"));
  closers.push(() => {
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  });
  const database = SqliteWorkspaceDatabase.open(join(directory, "velltric.db"));
  closers.push(() => {
    database.close();
  });
  const artifactStore = await FileArtifactStore.open(
    join(directory, "artifacts"),
  );
  const hostResolver: HostResolver = { resolve: () => Promise.resolve([]) };
  const scope = {
    projectStore: database.projects,
    scopeGrantStore: database.scopeGrants,
    urlParser: new WhatwgUrlParser(),
    hostResolver,
  };
  const manager = new SessionManager({
    ...scope,
    browser: new PlaywrightBrowser(browserOptions),
    sessionIdSource: new RandomUuidV7SessionIdSource(),
    clock: { now: () => Date.now() },
    artifactStore,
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
  const origin = await site();
  const grant = await grantScope(
    { ...scope, scopeGrantIdSource: new RandomUuidV7ScopeGrantIdSource() },
    {
      projectId: project.id,
      origin,
      pathPrefix: "/app",
      allowPrivateNetwork: true,
    },
  );
  const session = await manager.open(project.id);
  const read = async (evidenceId: Parameters<typeof readEvidence>[1]) =>
    new TextDecoder().decode(
      (
        await readEvidence(
          { snapshotStore: database.snapshots, artifactStore },
          evidenceId,
        )
      ).content,
    );
  const bytesOf = async (evidenceId: Parameters<typeof readEvidence>[1]) =>
    (
      await readEvidence(
        { snapshotStore: database.snapshots, artifactStore },
        evidenceId,
      )
    ).content;
  return {
    manager,
    session,
    origin,
    read,
    bytesOf,
    scope,
    project,
    grant,
    database,
  };
}

/** Width and height from a PNG's header. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe("blueprints of real captures", () => {
  it("derives structure and computed styles from a real page and stores them", async () => {
    const { manager, session, origin, database } = await setup();
    await manager.navigate(session.id, `${origin}/app/styled?visit=1`);

    const { snapshot, blueprint } = await manager.capture(session.id);

    expect(snapshot.limitations).toStrictEqual([]);
    expect(blueprint).toBeDefined();
    expect(blueprint?.target).toMatchObject({
      url: `${origin}/app/styled`,
      title: "Styled page",
      language: "pt-BR",
    });
    expect(blueprint?.structure.headings).toStrictEqual([
      { level: 1, text: "Main title" },
      { level: 2, text: "Section" },
    ]);
    expect(blueprint?.structure.links).toStrictEqual({
      total: 3,
      sameOrigin: 1,
      otherOrigin: 1,
      nonHttp: 1,
      sameOriginPaths: ["/app/docs"],
    });
    expect(blueprint?.structure.images).toStrictEqual({
      total: 2,
      withoutAlt: 1,
    });
    expect(blueprint?.structure.forms).toMatchObject({
      total: 1,
      buttons: 1,
      fields: { email: 1, checkbox: 1, select: 1 },
    });
    expect(blueprint?.style.samples).toStrictEqual([
      expect.objectContaining({
        element: "body",
        color: "rgb(20, 20, 20)",
        backgroundColor: "rgb(250, 250, 250)",
        fontFamily: "Georgia, serif",
        fontSize: "16px",
        lineHeight: "24px",
      }),
      expect.objectContaining({
        element: "h1",
        color: "rgb(200, 0, 0)",
        fontSize: "32px",
        fontWeight: "700",
      }),
      expect.objectContaining({ element: "a", color: "rgb(0, 0, 238)" }),
      expect.objectContaining({
        element: "button",
        color: "rgb(255, 255, 255)",
        backgroundColor: "rgb(0, 100, 0)",
        fontFamily: "Arial, sans-serif",
        fontWeight: "600",
      }),
    ]);
    expect(blueprint?.style.colors[0]?.value).toBe("rgb(20, 20, 20)");
    expect(blueprint?.style.fontFamilies[0]?.value).toBe("Georgia, serif");
    expect(
      database.snapshots.findBlueprintOfSnapshot(snapshot.id),
    ).toStrictEqual(blueprint);
  });

  it("derives a blueprint of the hostile page with none of its secrets", async () => {
    const { manager, session, origin } = await setup();
    await manager.navigate(session.id, `${origin}/app/page?visit=query-secret`);

    const { blueprint } = await manager.capture(session.id);
    const serialized = JSON.stringify(blueprint);

    expect(blueprint?.target.title).toBe("Visible title");
    // The link names port 80, another origin than the test server's.
    expect(blueprint?.structure.links).toStrictEqual({
      total: 1,
      sameOrigin: 0,
      otherOrigin: 1,
      nonHttp: 0,
      sameOriginPaths: [],
    });
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("owner@example.com");
    expect(serialized).not.toContain("0123456789abcdef");
  });
});

describe("scans at responsive viewports", () => {
  it("captures each viewport at its size, and each blueprint shows the page as it renders there", async () => {
    const { manager, session, origin, bytesOf, database, project } =
      await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/responsive`,
      [namedViewports.mobile, namedViewports.tablet, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
    );
    const captures = scanned.map((viewport) =>
      "capture" in viewport ? viewport.capture : undefined,
    );

    expect(
      scanned.map((viewport) => viewportLabel(viewport.viewport)),
    ).toStrictEqual(["mobile", "tablet", "desktop"]);
    expect(captures.map((capture) => capture?.snapshot.viewport)).toStrictEqual(
      [
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1280, height: 800 },
      ],
    );
    // The h1 sample follows the media queries.
    expect(
      captures.map(
        (capture) =>
          capture?.blueprint?.style.samples.find(
            (sample) => sample.element === "h1",
          )?.fontSize,
      ),
    ).toStrictEqual(["20px", "28px", "40px"]);
    expect(
      captures.map((capture) =>
        capture?.snapshot.limitations.includes("device_not_emulated"),
      ),
    ).toStrictEqual([true, true, false]);
    // Screenshots are as wide as their viewport.
    const widths: number[] = [];
    for (const capture of captures) {
      const shot = capture?.evidence.find((item) => item.kind === "screenshot");
      widths.push(
        shot === undefined ? 0 : pngSize(await bytesOf(shot.id)).width,
      );
    }
    expect(widths).toStrictEqual([390, 768, 1280]);
    expect(
      database.snapshots.findLatestBlueprint(project.id, {
        width: 390,
        height: 844,
      })?.id,
    ).toBe(captures[0]?.blueprint?.id);

    // The session renders at desktop again.
    await manager.navigate(session.id, `${origin}/app/responsive`);
    const after = await manager.capture(session.id);
    expect(after.snapshot.viewport).toStrictEqual({ width: 1280, height: 800 });
  }, 60_000);
});

describe("scans at sizes without a name", () => {
  it("captures at each size, the device not emulated only below desktop width", async () => {
    const { manager, session, origin, bytesOf } = await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/responsive`,
      [
        { width: 480, height: 700 },
        { width: 1920, height: 1080 },
      ],
      { beforeViewport: () => true, afterNavigation: () => true },
    );
    const captures = scanned.map((viewport) =>
      "capture" in viewport ? viewport.capture : undefined,
    );

    expect(
      captures.map((capture) => [
        capture?.snapshot.viewport,
        capture?.snapshot.limitations.includes("device_not_emulated"),
        capture?.blueprint?.style.samples.find(
          (sample) => sample.element === "h1",
        )?.fontSize,
      ]),
    ).toStrictEqual([
      [{ width: 480, height: 700 }, true, "20px"],
      [{ width: 1920, height: 1080 }, false, "40px"],
    ]);
    const widths: number[] = [];
    for (const capture of captures) {
      const shot = capture?.evidence.find((item) => item.kind === "screenshot");
      widths.push(
        shot === undefined ? 0 : pngSize(await bytesOf(shot.id)).width,
      );
    }
    expect(widths).toStrictEqual([480, 1920]);
  }, 60_000);
});

describe("scans at responsive viewports, with hostile pages", () => {
  it("loads a URL with a fragment again at every viewport", async () => {
    const { manager, session, origin } = await setup();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/responsive#top`,
      [namedViewports.mobile, namedViewports.desktop],
      { beforeViewport: () => true, afterNavigation: () => true },
    );

    // A navigation to the same URL with a fragment alone would not load the
    // page again, and would answer no status.
    expect(
      scanned.map((viewport) =>
        "navigation" in viewport ? viewport.navigation.status : undefined,
      ),
    ).toStrictEqual([200, 200]);
  }, 60_000);

  it("is not held by a page whose script never yields", async () => {
    const { manager, session, origin } = await setup({
      navigationTimeout: 3000,
      resizeTimeout: 1000,
    });
    const started = Date.now();

    const scanned = await manager.scan(
      session.id,
      `${origin}/app/spin`,
      [namedViewports.mobile, namedViewports.desktop],
      // The spinning page is not captured: only leaving it is tested.
      { beforeViewport: () => true, afterNavigation: () => false },
    );

    expect(
      scanned.map((viewport) => viewportLabel(viewport.viewport)),
    ).toStrictEqual(["mobile", "desktop"]);
    // Every step is bounded: clearing, resizing and navigating.
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);
});

describe("capture with the Playwright browser", () => {
  it("stores sanitized evidence of the page, with none of its secrets", async () => {
    const { manager, session, origin, read, bytesOf } = await setup();
    await manager.navigate(session.id, `${origin}/app/page?visit=query-secret`);

    const { snapshot, evidence } = await manager.capture(session.id);

    expect(snapshot.url).toBe(`${origin}/app/page`);
    expect(snapshot.viewport).toStrictEqual({ width: 1280, height: 800 });
    expect(snapshot.complete).toBe(true);
    expect(snapshot.limitations).toStrictEqual([
      "canvas_not_captured",
      "frames_not_captured",
      "shadow_roots_not_captured",
    ]);
    expect(evidence.map((item) => item.kind)).toStrictEqual([
      "screenshot",
      "dom",
      "css",
    ]);

    const [screenshot, dom, css] = evidence;
    if (screenshot === undefined || dom === undefined || css === undefined) {
      throw new Error("missing evidence");
    }
    const html = await read(dom.id);
    const sheets = await read(css.id);
    for (const content of [html, sheets]) {
      expect(content).not.toMatch(/secret/i);
      expect(content).not.toContain("owner@example.com");
      expect(content).not.toContain("0123456789abcdef0123456789abcdef");
    }
    expect(html).toContain("Hello visitor, mail [redacted]");
    expect(html).toContain("Visible title");
    expect(html).toContain('<input type="submit" value="Send">');
    expect(html).toContain('href="https://127.0.0.1/app/next"');
    expect(html).toContain('<img src="[redacted-url]" alt="inline image">');
    expect(sheets).toContain("p { color: red }");
    expect(sheets).toContain("/* source: http://127.0.0.1:");
    expect(sheets).not.toContain("color: blue");
    expect(sheets).not.toContain("shadow-only");
    expect(sheets).not.toContain(":host");

    const png = await bytesOf(screenshot.id);
    expect([...png.slice(0, 8)]).toStrictEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    expect(pngSize(png).width).toBe(1280);
    expect(png.length).toBe(screenshot.byteSize);
  }, 90_000);

  it("stores HTML that fetches nothing when it is opened in a browser", async () => {
    const { manager, session, origin, read } = await setup();
    await manager.navigate(session.id, `${origin}/app/page`);
    const { evidence } = await manager.capture(session.id);
    const dom = evidence.find((item) => item.kind === "dom");
    if (dom === undefined) throw new Error("no dom evidence");
    const html = await read(dom.id);

    // Serve the evidence from a server that records every request, and open
    // it in a browser with no guard at all.
    const requests: string[] = [];
    const server: Server = createServer((request, response) => {
      requests.push(request.url ?? "");
      response.writeHead(200, { "content-type": "text/html" });
      response.end(request.url === "/evidence.html" ? html : "");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    closers.push(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    const address = server.address();
    const port =
      typeof address === "object" && address !== null ? address.port : 0;
    const browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
    });
    closers.push(() => browser.close());
    const page = await browser.newPage();
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });

    await page.goto(`http://127.0.0.1:${String(port)}/evidence.html`);
    await page.waitForTimeout(1_500);

    expect(requests).toStrictEqual(["/evidence.html"]);
    expect(dialogs).toStrictEqual([]);
    // Paths stay; their query strings, which held the secrets, are gone.
    expect(html).toContain("/leak-fill");
    expect(html).not.toMatch(/secret/i);
  }, 90_000);

  it("clips the screenshot of a very tall page and records it", async () => {
    const { manager, session, origin, bytesOf } = await setup();
    await manager.navigate(session.id, `${origin}/app/tall`);

    const { snapshot, evidence } = await manager.capture(session.id);
    const screenshot = evidence.find((item) => item.kind === "screenshot");
    if (screenshot === undefined) throw new Error("no screenshot");

    expect(snapshot.limitations).toStrictEqual(["screenshot_clipped"]);
    expect(pngSize(await bytesOf(screenshot.id))).toStrictEqual({
      width: 1280,
      height: 16_384,
    });
  }, 90_000);

  it("captures nothing once the page is no longer in scope", async () => {
    const { manager, session, origin, scope, project, grant, database } =
      await setup();
    await manager.navigate(session.id, `${origin}/app/page`);
    revokeScopeGrant(scope, { projectId: project.id, grantId: grant.id });

    let error: unknown;
    try {
      await manager.capture(session.id);
    } catch (failure) {
      error = failure;
    }

    expect(error).toBeInstanceOf(CaptureNotInScopeError);
    expect(database.snapshots.listSnapshots(project.id, 10)).toStrictEqual([]);
  }, 90_000);
});
