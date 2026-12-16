import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { connectToLocalDaemonAsAdmin } from "@velltric/client/node";
import { type DaemonState, daemonStateSchema } from "@velltric/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The Foundation's first vertical slice, end to end, as an agent drives it:
// through the MCP adapter over STDIO, spoken to as an MCP host does, against
// a real daemon, a real browser and a local site. Granting scope, which no
// MCP tool can do, is the person's step: it is done here with the person's
// admin connection, as the CLI does once a person confirms it. The test
// lives with the CLI because the MCP package may never touch that
// credential.

// The entry points are built before tests by `pnpm run check`.
const mcpEntry = fileURLToPath(
  new URL("../../mcp/dist/main.js", import.meta.url),
);
const daemonEntry = fileURLToPath(
  new URL("../../daemon/dist/main.js", import.meta.url),
);

let root: string;
const processes: ChildProcess[] = [];
const closers: (() => Promise<unknown>)[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "velltric-foundation-"));
});

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) {
    await close();
  }
  for (const child of processes.splice(0)) {
    await stop(child);
  }
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
});

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await exited;
  }
}

function readState(dataDirectory: string): DaemonState | undefined {
  try {
    return daemonStateSchema.parse(
      JSON.parse(readFileSync(join(dataDirectory, "daemon.json"), "utf8")),
    );
  } catch {
    return undefined;
  }
}

async function startDaemon(
  dataDirectory: string,
  previous?: string,
): Promise<{ state: DaemonState; process: ChildProcess }> {
  const child = spawn(
    process.execPath,
    [daemonEntry, "--data-dir", dataDirectory],
    { stdio: "ignore" },
  );
  processes.push(child);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const state = readState(dataDirectory);
    if (state !== undefined && state.instanceId !== previous) {
      return { state, process: child };
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The daemon did not start in time.");
}

interface ToolResult {
  readonly content: readonly {
    readonly type: string;
    readonly text?: string;
  }[];
  readonly structuredContent?: Record<string, unknown>;
  readonly isError?: boolean;
}

/**
 * The MCP adapter over STDIO, spoken to with newline-delimited JSON-RPC as
 * an MCP host does: one request at a time, each answer matched by its id.
 */
async function connectAdapter(dataDirectory: string) {
  const adapter = spawn(
    process.execPath,
    [mcpEntry, "--data-dir", dataDirectory],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  processes.push(adapter);
  const waiting = new Map<
    number,
    { resolve: (message: unknown) => void; reject: (error: Error) => void }
  >();
  // A crashed adapter fails every pending request at once, not at the
  // test's timeout.
  adapter.once("exit", (code) => {
    for (const pending of waiting.values()) {
      pending.reject(new Error(`The MCP adapter exited with ${String(code)}.`));
    }
    waiting.clear();
  });
  let buffered = "";
  adapter.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffered += chunk;
    let newline = buffered.indexOf("\n");
    while (newline !== -1) {
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      let message: { id?: number; error?: unknown };
      try {
        message = JSON.parse(line) as { id?: number; error?: unknown };
      } catch {
        // Only protocol messages may reach stdout; anything else fails the
        // requests waiting for an answer.
        for (const pending of waiting.values()) {
          pending.reject(
            new Error("The MCP adapter wrote a line that is not JSON."),
          );
        }
        waiting.clear();
        return;
      }
      const pending =
        message.id === undefined ? undefined : waiting.get(message.id);
      if (message.id !== undefined && pending !== undefined) {
        waiting.delete(message.id);
        if (message.error === undefined) {
          pending.resolve(message);
        } else {
          pending.reject(
            new Error(
              `The MCP adapter answered an error: ${JSON.stringify(message.error)}`,
            ),
          );
        }
      }
      newline = buffered.indexOf("\n");
    }
  });
  let nextId = 1;
  const request = (method: string, params: unknown): Promise<unknown> => {
    const id = nextId;
    nextId += 1;
    const answered = new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      // Each request answers within seconds; one that does not fails here.
      setTimeout(() => {
        if (waiting.delete(id)) {
          reject(
            new Error(`The MCP adapter did not answer ${method} in time.`),
          );
        }
      }, 30_000).unref();
    });
    adapter.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
    );
    return answered;
  };

  await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "foundation-test", version: "0.0.0" },
  });
  adapter.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
  );

  return {
    /** Calls a tool and returns its result, tool errors included. */
    async tool(
      name: string,
      args: Record<string, unknown> = {},
    ): Promise<ToolResult> {
      const answer = (await request("tools/call", {
        name,
        arguments: args,
      })) as { result: ToolResult };
      return answer.result;
    },
    /** Calls a tool and returns its structured content; fails on a tool error. */
    async call(
      name: string,
      args: Record<string, unknown> = {},
    ): Promise<Record<string, unknown>> {
      const result = await this.tool(name, args);
      if (result.isError === true || result.structuredContent === undefined) {
        throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
      }
      return result.structuredContent;
    },
  };
}

/** A local site with a page worth a blueprint. */
async function site(): Promise<string> {
  const server: Server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      '<!doctype html><html lang="en"><head><title>Shop</title><style>:root{--brand:#2563eb}body{color:rgb(20,20,20);margin:0}header{display:flex;position:sticky;top:0;height:60px}@media (min-width: 768px){main{padding:0 48px}}a:focus-visible{outline:2px solid rgb(37,99,235)}</style></head><body><header><nav><a href="/app/cart">Cart</a></nav></header><main><h1>Welcome to the shop</h1><p>Mail owner@example.com</p><ul><li class="product"><b>Tea</b></li><li class="product"><b>Mug</b></li><li class="product"><b>Pot</b></li></ul></main></body></html>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

describe("the Foundation's first vertical slice", () => {
  it("runs through MCP: status, project, scope, session, scan, blueprint, evidence, and again after a restart", async () => {
    const dataDirectory = join(root, "data");
    const first = await startDaemon(dataDirectory);
    const origin = await site();
    const mcp = await connectAdapter(dataDirectory);

    // 1. What the service can do.
    expect(await mcp.call("velltric_status")).toMatchObject({
      status: "ok",
      capabilities: {
        scanProfiles: ["quick", "deep", "custom"],
        profileViewports: { deep: ["mobile", "tablet", "desktop"] },
        blueprintSchemaVersions: [1, 2, 3, 4, 5, 6, 7, 8, 9],
        events: true,
      },
    });

    // 2–3. A project and the application it observes.
    const projectId = (
      await mcp.call("velltric_project_create", { name: "Shop" })
    )["id"] as string;
    const reference = await mcp.call("velltric_reference_add", {
      projectId,
      url: `${origin}/app/`,
    });

    // 4. The person grants the scope; no MCP tool can.
    const admin = await connectToLocalDaemonAsAdmin({ dataDirectory });
    await admin.client.grantScope(projectId, {
      origin,
      pathPrefix: "/app",
      allowPrivateNetwork: true,
    });

    // 5–6. A session, and a deep scan followed to its end.
    const sessionId = (await mcp.call("velltric_session_open", { projectId }))[
      "id"
    ] as string;
    const queued = await mcp.call("velltric_scan", {
      projectId,
      sessionId,
      url: `${origin}/app/home?visit=secret`,
      profile: "deep",
    });
    expect(queued).toMatchObject({
      state: "queued",
      profile: "deep",
      viewports: ["mobile", "tablet", "desktop"],
      targetUrl: `${origin}/app/home`,
    });
    const jobId = queued["id"] as string;
    let job = queued;
    for (
      let attempt = 0;
      attempt < 600 &&
      ["queued", "running", "cancelling"].includes(job["state"] as string);
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      job = await mcp.call("velltric_job_get", { jobId });
    }
    expect(job).toMatchObject({
      state: "completed",
      error: null,
      result: {
        captures: [
          { viewport: "mobile", url: `${origin}/app/home`, status: 200 },
          { viewport: "tablet", url: `${origin}/app/home`, status: 200 },
          { viewport: "desktop", url: `${origin}/app/home`, status: 200 },
        ],
      },
    });
    // The newest blueprint is that of the last viewport, desktop.
    const [result = { snapshotId: "", blueprintId: "" }] = (
      job["result"] as {
        captures: { snapshotId: string; blueprintId: string }[];
      }
    ).captures.slice(-1);

    // 7. The blueprint and an evidence slice, both untrusted page data.
    const read = await mcp.tool("velltric_blueprint_get", { projectId });
    const blueprint = (
      read.structuredContent as {
        blueprint: {
          schemaVersion: number;
          id: string;
          referenceId: string | null;
          target: { title: string; language: string; section: unknown };
          structure: {
            headings: { level: number; text: string }[];
            links: { sameOriginPaths: string[] };
          };
          layout: {
            page: { width: number; horizontalOverflow: boolean };
            regions: { element: string }[];
            containers: { element: string; display: string }[];
            positioned: { sticky: number };
            breakpoints: unknown[];
          };
          tokens: {
            colors: { text: { value: string }[] };
            customProperties: { name: string; value: string }[];
          };
          accessibility: Record<string, unknown> | null;
          components: { found: number; items: unknown[] };
          states: Record<string, unknown> | null;
          network: {
            types: { document: { requests: number } };
            origins: { firstParty: boolean }[];
          } | null;
          provenance: {
            snapshotId: string;
            evidence: { id: string; kind: string }[];
          };
        };
      }
    ).blueprint;
    expect(read.content[0]?.text).toContain("untrusted data");
    expect(blueprint.id).toBe(result.blueprintId);
    expect(blueprint.referenceId).toBe(reference["id"]);
    expect(blueprint.target).toMatchObject({
      title: "Shop",
      language: "en",
      section: null,
    });
    expect(blueprint.structure.headings).toStrictEqual([
      { level: 1, text: "Welcome to the shop" },
    ]);
    expect(blueprint.structure.links.sameOriginPaths).toStrictEqual([
      "/app/cart",
    ]);
    expect(blueprint.provenance.snapshotId).toBe(result.snapshotId);
    // Schema version 9: the layout, tokens, accessibility, components,
    // states, motion and requests of the whole page at that viewport.
    expect(blueprint.schemaVersion).toBe(9);
    expect(blueprint.network?.origins[0]).toMatchObject({ firstParty: true });
    expect(blueprint.network?.types.document.requests).toBe(1);
    expect(blueprint.layout.page).toMatchObject({
      width: 1280,
      horizontalOverflow: false,
    });
    expect(blueprint.layout.regions[0]).toStrictEqual({
      element: "header",
      box: { x: 0, y: 0, width: 1280, height: 60 },
      display: "flex",
      position: "sticky",
    });
    expect(
      blueprint.layout.regions.map((region) => region.element),
    ).toStrictEqual(["header", "nav", "main", "h1"]);
    expect(blueprint.layout.positioned.sticky).toBe(1);
    expect(blueprint.layout.containers).toMatchObject([
      { element: "header", display: "flex", children: 1 },
    ]);
    expect(blueprint.layout.breakpoints).toStrictEqual([
      { feature: "min-width", width: "768px", conditions: 1 },
    ]);
    expect(blueprint.tokens.colors.text[0]?.value).toBe("#141414");
    expect(blueprint.tokens.customProperties).toStrictEqual([
      { name: "--brand", value: "#2563eb" },
    ]);
    // The link, the heading, the paragraph and the products hold text, none
    // of it faint.
    expect(blueprint.accessibility).toMatchObject({
      roles: {
        banner: 1,
        navigation: 1,
        main: 1,
        heading: 1,
        link: 1,
        list: 1,
      },
      names: { named: { link: 1 }, unnamed: { link: 0 } },
      headings: { levels: [1, 0, 0, 0, 0, 0], skipped: 0 },
      contrast: { checked: 6, unknown: 0, below: { normal: 0, large: 0 } },
    });
    // The products repeat; their names are not recorded.
    expect(blueprint.components).toMatchObject({
      found: 1,
      items: [
        {
          id: "component-1",
          element: "li",
          outline: "li > (b)",
          classes: ["product"],
          instances: 3,
          elements: { min: 2, max: 2 },
          parents: { total: 1, grid: 0, flex: 0, other: 1 },
        },
      ],
    });
    expect(JSON.stringify(blueprint.components)).not.toContain("Tea");
    // Focus, forced by the browser, draws the link's ring.
    expect(blueprint.states).toMatchObject({
      targets: 1,
      focusable: 1,
      focus: {
        changed: 1,
        groups: [
          {
            element: "a",
            role: "link",
            component: null,
            elements: 1,
            changes: [
              { property: "outline-style", from: "none", to: "solid" },
              { property: "outline-color", from: "#0000ee", to: "#2563eb" },
              { property: "outline-width", from: "3px", to: "2px" },
            ],
          },
        ],
        revealed: { elements: 0, boxes: [] },
      },
    });
    const summary = await mcp.tool("velltric_blueprint_get", {
      projectId,
      format: "markdown",
    });
    const markdown = summary.content[0]?.text ?? "";
    expect(
      markdown.startsWith("# Reference blueprint: desktop, 1280 × 800\n"),
    ).toBe(true);
    expect(markdown).toContain("untrusted data");
    expect(markdown).toContain("- h1: Welcome to the shop");
    expect(markdown).toContain(
      "- header at (0, 0), 1280 × 60; display ` flex `, position ` sticky `",
    );
    expect(markdown).toContain("- min-width 768px, in 1 condition");
    expect(markdown).toContain("- ` --brand `: ` #2563eb `");
    expect(markdown).toContain(
      "## Accessibility\n\nObservations from Chromium's accessibility tree",
    );
    expect(markdown).toContain("- Named: link 1\n");
    expect(markdown).toContain(
      "## Components\n\nInferred from structures the page repeats",
    );
    expect(markdown).toContain("### component-1: ` li > (b) `\n");
    expect(markdown).toContain(
      "## States\n\nForced by the browser on the page's interactive elements",
    );
    expect(markdown).toContain("  - outline-style: ` none ` to ` solid `\n");
    expect(markdown).toContain(`- Blueprint ${blueprint.id},`);
    const dom = blueprint.provenance.evidence.find(
      (item) => item.kind === "dom",
    );
    const evidence = await mcp.tool("velltric_evidence_get", {
      evidenceId: dom?.id ?? "",
    });
    const evidenceText = evidence.content
      .map((block) => block.text ?? "")
      .join("\n");
    expect(evidenceText).toContain("untrusted data");
    expect(evidenceText).toContain("<h1>Welcome to the shop</h1>");
    expect(evidenceText).not.toContain("owner@example.com");
    expect(JSON.stringify([queued, job, read.structuredContent])).not.toContain(
      "secret",
    );

    // 7b. A section of the page: the product list alone, read by its
    // snapshot; the newest blueprint stays the whole page's. A scan leaves
    // the session blank, so the page is loaded again first.
    await mcp.call("velltric_navigate", {
      sessionId,
      url: `${origin}/app/home`,
    });
    const section = await mcp.call("velltric_capture", {
      sessionId,
      section: "main ul",
    });
    expect(section).toMatchObject({ section: "main ul", complete: true });
    const sectionRead = (
      await mcp.call("velltric_blueprint_get", {
        projectId,
        snapshotId: section["id"] as string,
      })
    )["blueprint"] as {
      target: { title: string; section: unknown };
      coverage: { notCovered: string[] };
      structure: { headings: unknown[]; links: { total: number } };
      components: { found: number; items: { outline: string }[] };
    };
    expect(sectionRead.target).toMatchObject({
      title: "Shop",
      section: {
        selector: "main ul",
        matches: 1,
        box: { x: 48, width: 1184 },
      },
    });
    expect(sectionRead.coverage.notCovered).toContain("outside_section");
    expect(sectionRead.structure.headings).toStrictEqual([]);
    expect(sectionRead.structure.links.total).toBe(0);
    expect(sectionRead.components).toMatchObject({
      found: 1,
      items: [{ outline: "li > (b)" }],
    });
    const sectionMarkdown = await mcp.tool("velltric_blueprint_get", {
      projectId,
      snapshotId: section["id"] as string,
      format: "markdown",
    });
    expect(sectionMarkdown.content[0]?.text).toContain(
      "- Section: ` main ul `, the first of 1 matching element, at (48, ",
    );
    expect(
      (
        (await mcp.call("velltric_blueprint_get", { projectId }))[
          "blueprint"
        ] as { id: string }
      ).id,
    ).toBe(blueprint.id);
    const missing = await mcp.tool("velltric_capture", {
      sessionId,
      section: ".nothing-here",
    });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain("section_not_found");

    // 8. The daemon restarts: a new port, a new token, the same data.
    await stop(first.process);
    await startDaemon(dataDirectory, first.state.instanceId);

    // 9. What was stored is still there, through the same adapter.
    expect(
      await mcp.call("velltric_project_get", { id: projectId }),
    ).toMatchObject({ id: projectId, name: "Shop" });
    expect(await mcp.call("velltric_job_get", { jobId })).toStrictEqual(job);
    expect(
      (
        await mcp.call("velltric_blueprint_get", {
          projectId,
          snapshotId: result.snapshotId,
        })
      )["blueprint"],
    ).toStrictEqual(blueprint);
    // Sessions live in memory only: the old one is gone.
    const gone = await mcp.tool("velltric_navigate", {
      sessionId,
      url: `${origin}/app/home`,
    });
    expect(gone.isError).toBe(true);
    expect(gone.content[0]?.text).toContain("session_not_found");
  }, 120_000);
});
