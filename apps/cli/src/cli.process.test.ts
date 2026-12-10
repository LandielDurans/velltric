import { type ChildProcess, spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { VelltricApiError, VelltricClient } from "@velltric/client";
import {
  connectToLocalDaemon,
  connectToLocalDaemonAsAdmin,
} from "@velltric/client/node";
import { daemonAdminStateSchema, daemonStateSchema } from "@velltric/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runCli } from "./program.js";

// Both entry points are built before tests by `pnpm run check`.
const cliEntry = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const daemonEntry = fileURLToPath(
  new URL("../../daemon/dist/main.js", import.meta.url),
);

let root: string;
const daemons: ChildProcess[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "velltric-cli-process-"));
});

afterEach(async () => {
  for (const daemon of daemons.splice(0)) {
    if (daemon.exitCode === null && daemon.signalCode === null) {
      const exited = new Promise((resolve) => daemon.once("exit", resolve));
      daemon.kill();
      await exited;
    }
  }

  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
});

interface CliResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function velltric(
  dataDirectory: string,
  ...args: string[]
): Promise<CliResult> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [cliEntry, "--data-dir", dataDirectory, ...args],
      {
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout
      .setEncoding("utf8")
      .on("data", (chunk: string) => (stdout += chunk));
    child.stderr
      .setEncoding("utf8")
      .on("data", (chunk: string) => (stderr += chunk));
    child.once("exit", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * Starts a daemon when `spawnIt`, then reads the token the data directory
 * records, after a short wait when there is none yet.
 */
async function startDaemonOnce(
  dataDirectory: string,
  spawnIt: boolean,
): Promise<string> {
  if (spawnIt) {
    daemons.push(
      spawn(process.execPath, [daemonEntry, "--data-dir", dataDirectory], {
        stdio: "ignore",
      }),
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  try {
    return daemonStateSchema.parse(
      JSON.parse(readFileSync(join(dataDirectory, "daemon.json"), "utf8")),
    ).token;
  } catch {
    return "";
  }
}

async function startDaemon(dataDirectory: string): Promise<string> {
  const daemon = spawn(
    process.execPath,
    [daemonEntry, "--data-dir", dataDirectory],
    {
      stdio: "ignore",
    },
  );
  daemons.push(daemon);

  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      return daemonStateSchema.parse(
        JSON.parse(readFileSync(join(dataDirectory, "daemon.json"), "utf8")),
      ).token;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  throw new Error("The daemon did not start in time.");
}

/** The evidence files stored in a data directory. */
function artifactFiles(dataDirectory: string): string[] {
  const root = join(dataDirectory, "artifacts", "sha256");
  return readdirSync(root).flatMap((shard) =>
    readdirSync(join(root, shard)).filter((name) => !name.startsWith(".")),
  );
}

describe("velltric command against a real daemon", () => {
  it("deletes a snapshot as the person, and its files go at the next start", async () => {
    const dataDirectory = join(root, "data");
    const firstToken = await startDaemon(dataDirectory);
    const site = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<h1>Deleted soon</h1>");
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${String((site.address() as AddressInfo).port)}`;
      const projectId = (
        JSON.parse(
          (await velltric(dataDirectory, "--json", "project", "create", "Temp"))
            .stdout,
        ) as { id: string }
      ).id;
      const admin = await connectToLocalDaemonAsAdmin({ dataDirectory });
      await admin.client.grantScope(projectId, {
        origin,
        pathPrefix: "/app",
        allowPrivateNetwork: true,
      });
      const sessionId = (
        JSON.parse(
          (
            await velltric(
              dataDirectory,
              "--json",
              "session",
              "open",
              projectId,
            )
          ).stdout,
        ) as { id: string }
      ).id;
      await velltric(
        dataDirectory,
        "session",
        "navigate",
        sessionId,
        `${origin}/app/`,
      );
      const snapshotId = (
        JSON.parse(
          (await velltric(dataDirectory, "--json", "capture", sessionId))
            .stdout,
        ) as { id: string }
      ).id;
      expect(artifactFiles(dataDirectory)).toHaveLength(3);

      // The CLI asks a person to confirm in a terminal; here the person's
      // admin connection deletes directly.
      await admin.client.deleteSnapshot(snapshotId);
      const gone = await velltric(dataDirectory, "snapshot", "get", snapshotId);

      expect(gone.code).toBe(5);
      expect(gone.stderr).toContain("snapshot_not_found");
      // Just published, the files are kept in case a capture refers to them.
      expect(artifactFiles(dataDirectory)).toHaveLength(3);

      const [daemon] = daemons;
      if (daemon !== undefined) {
        const exited = new Promise((resolve) => daemon.once("exit", resolve));
        daemon.kill();
        await exited;
      }
      // Wait for the new daemon's own state, not a file the old one left.
      let token = firstToken;
      for (
        let attempt = 0;
        attempt < 100 && (token === firstToken || token === "");
        attempt += 1
      ) {
        token = await startDaemonOnce(dataDirectory, attempt === 0);
      }

      expect(artifactFiles(dataDirectory)).toStrictEqual([]);
      const status = JSON.parse(
        (await velltric(dataDirectory, "--json", "status")).stdout,
      ) as { usage: { snapshots: number; artifactFiles: number } };
      expect(status.usage).toMatchObject({ snapshots: 0, artifactFiles: 0 });
    } finally {
      site.closeAllConnections();
      await new Promise((resolve) => site.close(resolve));
    }
  }, 90_000);

  it("runs every command in human and JSON output", async () => {
    const dataDirectory = join(root, "data");
    const token = await startDaemon(dataDirectory);
    const results: CliResult[] = [];
    const run = async (...args: string[]): Promise<CliResult> => {
      const result = await velltric(dataDirectory, ...args);
      results.push(result);
      return result;
    };

    const status = await run("status");
    expect(status.code).toBe(0);
    expect(status.stdout).toMatch(/^Velltric daemon is running: version /);
    const statusJson = await run("--json", "status");
    expect(JSON.parse(statusJson.stdout)).toMatchObject({
      status: "ok",
      schemaVersion: 8,
      capabilities: {
        scanProfiles: ["quick", "deep", "custom"],
        profileViewports: { quick: ["desktop"] },
        events: true,
      },
    });

    const created = await run("project", "create", "Checkout");
    expect(created.code).toBe(0);
    expect(created.stdout).toMatch(/^Created project \S+ {2}Checkout\n$/);
    const createdJson = await run("--json", "project", "create", "Storefront");
    const storefront = JSON.parse(createdJson.stdout) as {
      id: string;
      name: string;
    };
    expect(storefront.name).toBe("Storefront");

    const listed = await run("project", "list");
    expect(listed.code).toBe(0);
    expect(listed.stdout.trimEnd().split("\n").toSorted()).toHaveLength(2);
    expect(listed.stdout).toContain(`${storefront.id}  Storefront\n`);
    const listedJson = await run("--json", "project", "list");
    expect(
      (
        JSON.parse(listedJson.stdout) as { projects: { name: string }[] }
      ).projects
        .map((project) => project.name)
        .toSorted(),
    ).toStrictEqual(["Checkout", "Storefront"]);

    const found = await run("project", "get", storefront.id);
    expect(found.stdout).toBe(`${storefront.id}  Storefront\n`);
    const foundJson = await run("--json", "project", "get", storefront.id);
    expect(JSON.parse(foundJson.stdout)).toStrictEqual(storefront);

    for (const result of results) {
      expect(result.code).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).not.toContain(token);
    }
  }, 60_000);

  it("registers and lists references", async () => {
    const dataDirectory = join(root, "data");
    await startDaemon(dataDirectory);
    const created = await velltric(
      dataDirectory,
      "--json",
      "project",
      "create",
      "Site",
    );
    const projectId = (JSON.parse(created.stdout) as { id: string }).id;

    const primary = await velltric(
      dataDirectory,
      "--json",
      "reference",
      "add",
      "--primary",
      projectId,
      "https://App.Example.com/home",
    );
    const complementary = await velltric(
      dataDirectory,
      "reference",
      "add",
      projectId,
      "http://docs.example.com/",
    );
    const secondPrimary = await velltric(
      dataDirectory,
      "reference",
      "add",
      "--primary",
      projectId,
      "https://b.example/",
    );
    const listed = await velltric(
      dataDirectory,
      "reference",
      "list",
      projectId,
    );

    expect(JSON.parse(primary.stdout)).toMatchObject({
      role: "primary",
      url: "https://app.example.com/home",
    });
    expect(complementary.code).toBe(0);
    expect(complementary.stdout).toMatch(
      /^Added \S+ {2}complementary {2}http:\/\/docs\.example\.com\/\n$/,
    );
    expect(secondPrimary.code).toBe(5);
    expect(secondPrimary.stderr).toBe(
      "The project already has a primary reference. (primary_reference_exists)\n",
    );
    expect(listed.stdout.trimEnd().split("\n")).toHaveLength(2);
  }, 60_000);

  it("grants scope only with the admin token and a person's confirmation", async () => {
    const dataDirectory = join(root, "data");
    const token = await startDaemon(dataDirectory);
    const adminToken = daemonAdminStateSchema.parse(
      JSON.parse(
        readFileSync(join(dataDirectory, "daemon-admin.json"), "utf8"),
      ),
    ).adminToken;
    const created = await velltric(
      dataDirectory,
      "--json",
      "project",
      "create",
      "Local app",
    );
    const projectId = (JSON.parse(created.stdout) as { id: string }).id;

    // The CLI runs without a terminal here, so it refuses to grant.
    const unconfirmed = await velltric(
      dataDirectory,
      "scope",
      "grant",
      "--allow-private-network",
      projectId,
      "http://localhost:5173",
    );
    expect(unconfirmed.code).toBe(3);
    expect(unconfirmed.stderr).toContain("interactive terminal");

    // The ordinary token, the one an agent holds, cannot grant either.
    const ordinary = await connectToLocalDaemon({ dataDirectory });
    const refused = await ordinary.client
      .grantScope(projectId, {
        origin: "http://localhost:5173",
        allowPrivateNetwork: true,
      })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(refused).toBeInstanceOf(VelltricApiError);
    expect(refused).toHaveProperty("code", "admin_token_required");

    const admin = await connectToLocalDaemonAsAdmin({ dataDirectory });
    const grant = await admin.client.grantScope(projectId, {
      origin: "http://localhost:5173",
      allowPrivateNetwork: true,
    });

    const listed = await velltric(dataDirectory, "scope", "list", projectId);
    const allowed = await velltric(
      dataDirectory,
      "scope",
      "check",
      projectId,
      "http://localhost:5173/app",
    );
    const denied = await velltric(
      dataDirectory,
      "scope",
      "check",
      projectId,
      "http://169.254.169.254/latest/meta-data",
    );
    const unrevoked = await velltric(
      dataDirectory,
      "scope",
      "revoke",
      projectId,
      grant.id,
    );

    expect(listed.stdout).toBe(
      `${grant.id}  http://localhost:5173/  private network allowed\n`,
    );
    expect(allowed.stdout).toBe(
      "Allowed; checked addresses: 127.0.0.1, ::1.\n",
    );
    expect(denied.stdout).toBe("Denied: always_denied_destination.\n");
    expect(unrevoked.code).toBe(3);
    expect(
      (await ordinary.client.listScopeGrants(projectId)).grants,
    ).toHaveLength(1);
    for (const result of [unconfirmed, listed, allowed, denied, unrevoked]) {
      expect(result.stdout + result.stderr).not.toContain(token);
      expect(result.stdout + result.stderr).not.toContain(adminToken);
    }
  }, 60_000);

  it("opens a session and navigates only within the granted scope", async () => {
    const dataDirectory = join(root, "data");
    await startDaemon(dataDirectory);
    const hits: string[] = [];
    const site = createServer((request, response) => {
      hits.push(request.url ?? "");
      if (request.url === "/app/to-admin") {
        response.writeHead(302, { location: "/admin" });
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        '<title>App home</title><h1>Welcome</h1><img src="/outside.png"><p>app</p><input value="typed-secret"><script>var key = "script-secret";</script>',
      );
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = site.address() as AddressInfo;
      const origin = `http://127.0.0.1:${String(port)}`;
      const created = await velltric(
        dataDirectory,
        "--json",
        "project",
        "create",
        "Local",
      );
      const projectId = (JSON.parse(created.stdout) as { id: string }).id;
      const admin = await connectToLocalDaemonAsAdmin({ dataDirectory });
      await admin.client.grantScope(projectId, {
        origin,
        pathPrefix: "/app",
        allowPrivateNetwork: true,
      });

      const opened = await velltric(
        dataDirectory,
        "--json",
        "session",
        "open",
        projectId,
      );
      // Shows the daemon's error, such as a missing browser, if it fails.
      expect(opened.stderr).toBe("");
      expect(opened.code).toBe(0);
      const sessionId = (JSON.parse(opened.stdout) as { id: string }).id;
      const inside = await velltric(
        dataDirectory,
        "session",
        "navigate",
        sessionId,
        `${origin}/app/home?token=secret`,
      );
      const captured = await velltric(
        dataDirectory,
        "--json",
        "capture",
        sessionId,
      );
      expect(captured.stderr).toBe("");
      const snapshot = JSON.parse(captured.stdout) as {
        id: string;
        url: string;
        blueprintId: string | null;
        evidence: { id: string; kind: string }[];
      };
      const blueprinted = await velltric(
        dataDirectory,
        "blueprint",
        "get",
        projectId,
        "--snapshot",
        snapshot.id,
      );
      expect(blueprinted.stderr).toBe("");
      const blueprint = JSON.parse(blueprinted.stdout) as {
        id: string;
        target: { url: string; title: string };
        structure: { headings: unknown[] };
        provenance: { snapshotId: string };
      };
      expect(blueprint.id).toBe(snapshot.blueprintId);
      expect(blueprint.target).toMatchObject({
        url: `${origin}/app/home`,
        title: "App home",
      });
      expect(blueprint.structure.headings).toStrictEqual([
        { level: 1, text: "Welcome" },
      ]);
      expect(blueprint.provenance.snapshotId).toBe(snapshot.id);
      expect(blueprinted.stdout).not.toContain("secret");
      const scanned = await velltric(
        dataDirectory,
        "--json",
        "scan",
        "--wait",
        "--viewports",
        "1440x900,mobile",
        projectId,
        sessionId,
        `${origin}/app/home?scan=secret`,
      );
      expect(scanned.stderr).toBe("");
      expect(scanned.code).toBe(0);
      const job = JSON.parse(scanned.stdout) as {
        id: string;
        profile: string;
        viewports: string[];
        state: string;
        targetUrl: string;
        result: {
          captures: {
            viewport: string;
            snapshotId: string;
            blueprintId: string | null;
            blockedOrigins: string[];
          }[];
        };
      };
      expect(job).toMatchObject({
        profile: "custom",
        viewports: ["mobile", "1440x900"],
        state: "completed",
        targetUrl: `${origin}/app/home`,
      });
      // One capture for each viewport, narrowest first; the refused
      // /outside.png by its origin only.
      expect(
        job.result.captures.map((capture) => [
          capture.viewport,
          capture.blockedOrigins,
        ]),
      ).toStrictEqual([
        ["mobile", [origin]],
        ["1440x900", [origin]],
      ]);
      const mobileBlueprint = await velltric(
        dataDirectory,
        "blueprint",
        "get",
        projectId,
        "--viewport",
        "mobile",
        "--markdown",
      );
      expect(mobileBlueprint.stdout).toContain(
        "# Reference blueprint: mobile, 390 × 844",
      );
      const wideBlueprint = await velltric(
        dataDirectory,
        "--json",
        "blueprint",
        "get",
        projectId,
        "--viewport",
        "1440x900",
      );
      expect(wideBlueprint.code).toBe(0);
      expect(JSON.parse(wideBlueprint.stdout)).toMatchObject({
        id: job.result.captures[1]?.blueprintId,
        target: { viewport: { width: 1440, height: 900 } },
      });
      const tooWide = await velltric(
        dataDirectory,
        "blueprint",
        "get",
        projectId,
        "--viewport",
        "3841x900",
      );
      expect(tooWide.code).not.toBe(0);
      expect(tooWide.stderr).toContain("unsupported_viewport");
      const scannedSnapshot = await velltric(
        dataDirectory,
        "--json",
        "snapshot",
        "get",
        job.result.captures[1]?.snapshotId ?? "",
      );
      expect(scannedSnapshot.code).toBe(0);
      const jobs = await velltric(dataDirectory, "job", "list", projectId);
      expect(jobs.stdout).toBe(
        `${job.id}  completed (capturing)  ${origin}/app/home\n`,
      );
      expect(scanned.stdout + jobs.stdout).not.toContain("secret");
      const domId =
        snapshot.evidence.find((item) => item.kind === "dom")?.id ?? "";
      const domFile = join(root, "page.html");
      const written = await velltric(
        dataDirectory,
        "evidence",
        "get",
        domId,
        "--output",
        domFile,
      );
      expect(snapshot.url).toBe(`${origin}/app/home`);
      expect(snapshot.evidence.map((item) => item.kind)).toStrictEqual([
        "screenshot",
        "dom",
        "css",
      ]);
      expect(written.code).toBe(0);
      expect(readFileSync(domFile, "utf8")).toContain("<p>app</p>");
      expect(readFileSync(domFile, "utf8")).toContain("<h1>Welcome</h1>");
      expect(readFileSync(domFile, "utf8")).not.toContain("secret");
      const outside = await velltric(
        dataDirectory,
        "session",
        "navigate",
        sessionId,
        `${origin}/admin`,
      );
      const redirected = await velltric(
        dataDirectory,
        "session",
        "navigate",
        sessionId,
        `${origin}/app/to-admin`,
      );
      const closed = await velltric(
        dataDirectory,
        "session",
        "close",
        sessionId,
      );
      const listed = await velltric(
        dataDirectory,
        "session",
        "list",
        projectId,
      );

      expect(opened.code).toBe(0);
      expect(inside.code).toBe(0);
      expect(inside.stdout).toBe(
        // /outside.png is on the page's own origin, outside the prefix.
        `Loaded ${origin}/app/home (status 200); 1 request outside the scope blocked; origins: ${origin}.\n`,
      );
      expect(outside.code).toBe(5);
      expect(outside.stderr).toContain(
        "(navigation_blocked: no_matching_grant)",
      );
      expect(redirected.code).toBe(5);
      expect(redirected.stderr).toContain("navigation_blocked");
      expect(closed.code).toBe(0);
      expect(listed.stdout).toBe("No open sessions.\n");
      expect(hits).not.toContain("/admin");
      expect(hits).not.toContain("/outside.png");
      for (const result of [inside, outside, redirected]) {
        expect(result.stdout + result.stderr).not.toContain("secret");
      }
    } finally {
      site.closeAllConnections();
      await new Promise((resolve) => site.close(resolve));
    }
  }, 90_000);

  it("waits for a scan by its events, and by reading the job once the stream is cut", async () => {
    const dataDirectory = join(root, "data");
    const token = await startDaemon(dataDirectory);
    const { port: daemonPort } = daemonStateSchema.parse(
      JSON.parse(readFileSync(join(dataDirectory, "daemon.json"), "utf8")),
    );
    const site = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<title>App home</title><h1>Welcome</h1>");
    });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = site.address() as AddressInfo;
      const origin = `http://127.0.0.1:${String(port)}`;
      const admin = await connectToLocalDaemonAsAdmin({ dataDirectory });
      const projectId = (await admin.client.createProject("Events")).id;
      await admin.client.grantScope(projectId, {
        origin,
        pathPrefix: "/app",
        allowPrivateNetwork: true,
      });
      const sessionId = (await admin.client.openSession(projectId)).id;

      // The CLI runs in this process, through a fetch that records each
      // request and, when `cut`, breaks the event stream after its first
      // event.
      const calls: string[] = [];
      let cut = false;
      const recorded: typeof fetch = async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
        );
        calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
        const response = await fetch(input, init);
        if (
          !cut ||
          !url.pathname.endsWith("/events") ||
          response.body === null
        ) {
          return response;
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const broken = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const chunk = (await reader.read()) as {
              done: boolean;
              value?: Uint8Array;
            };
            if (chunk.done || chunk.value === undefined) {
              controller.close();
              return;
            }
            controller.enqueue(chunk.value);
            if (decoder.decode(chunk.value).includes("event: job")) {
              await reader.cancel();
              controller.error(new Error("connection reset"));
            }
          },
        });
        return new Response(broken, {
          status: response.status,
          headers: response.headers,
        });
      };
      const connect = () =>
        Promise.resolve({
          client: new VelltricClient({
            baseUrl: `http://127.0.0.1:${String(daemonPort)}/api/v1`,
            token,
            fetch: recorded,
          }),
          dataDirectory,
          port: daemonPort,
          instanceId: "local",
        });
      const pauses: number[] = [];
      const scan = async () => {
        const output = {
          stdout: [] as string[],
          stderr: [] as string[],
          out(line: string) {
            this.stdout.push(line);
          },
          error(line: string) {
            this.stderr.push(line);
          },
        };
        calls.length = 0;
        const code = await runCli(
          [
            "--json",
            "scan",
            "--wait",
            projectId,
            sessionId,
            `${origin}/app/home`,
          ],
          output,
          connect,
          {
            pause: (milliseconds) => {
              pauses.push(milliseconds);
              return new Promise((resolve) =>
                setTimeout(resolve, milliseconds),
              );
            },
          },
        );
        return {
          code,
          stderr: output.stderr,
          job: JSON.parse(output.stdout.join("\n")) as {
            id: string;
            state: string;
          },
        };
      };

      const followed = await scan();
      expect(followed.stderr).toStrictEqual([]);
      expect(followed.code).toBe(0);
      expect(followed.job.state).toBe("completed");
      // Followed by its events: no reading every interval. A step slower
      // than 10 seconds may add a reading of the job, never a pause.
      expect(calls.slice(0, 2)).toStrictEqual([
        "GET /api/v1/events",
        "POST /api/v1/scans",
      ]);
      expect(pauses).toStrictEqual([]);

      cut = true;
      const recovered = await scan();
      expect(recovered.stderr).toStrictEqual([]);
      expect(recovered.code).toBe(0);
      expect(recovered.job.state).toBe("completed");
      expect(calls.slice(0, 3)).toStrictEqual([
        "GET /api/v1/events",
        "POST /api/v1/scans",
        `GET /api/v1/jobs/${recovered.job.id}`,
      ]);
      expect(pauses.length).toBeGreaterThan(0);
    } finally {
      site.closeAllConnections();
      await new Promise((resolve) => site.close(resolve));
    }
  }, 90_000);

  it("exits with 5 for an API error and 2 for a usage error", async () => {
    const dataDirectory = join(root, "data");
    await startDaemon(dataDirectory);

    const missing = await velltric(
      dataDirectory,
      "project",
      "get",
      "01890000-0000-7000-8000-000000000009",
    );
    expect(missing.code).toBe(5);
    expect(missing.stdout).toBe("");
    expect(missing.stderr).toBe(
      "The project does not exist. (project_not_found)\n",
    );

    const blank = await velltric(dataDirectory, "project", "create", "   ");
    expect(blank.code).toBe(5);
    expect(blank.stderr).toContain("(invalid_project_name)");

    expect((await velltric(dataDirectory, "project", "create")).code).toBe(2);
    expect((await velltric(dataDirectory)).code).toBe(2);
  }, 30_000);

  it("exits with 4 and explains how to start the daemon when none runs", async () => {
    const result = await velltric(join(root, "empty"), "status");

    expect(result.code).toBe(4);
    expect(result.stderr).toContain("No Velltric daemon is running");
    expect(result.stderr).toContain("Start it with");
  }, 30_000);

  it("exits with 4 when the recorded daemon was killed", async () => {
    const dataDirectory = join(root, "data");
    await startDaemon(dataDirectory);
    const [daemon] = daemons;
    const exited = new Promise((resolve) => daemon?.once("exit", resolve));
    daemon?.kill("SIGKILL");
    await exited;

    const result = await velltric(dataDirectory, "project", "list");

    expect(result.code).toBe(4);
    expect(result.stderr).toContain("not reachable");
    expect(result.stderr).toContain("Start it with");
  }, 30_000);

  it("exits with 1 when the recorded port answers outside the contract", async () => {
    const dataDirectory = join(root, "data");
    const server = createServer((_request, response) => {
      response.writeHead(502, { "content-type": "text/html" });
      response.end("<html>Bad Gateway</html>");
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const { port } = server.address() as AddressInfo;
      mkdirSync(dataDirectory);
      writeFileSync(
        join(dataDirectory, "daemon.json"),
        JSON.stringify({
          schemaVersion: 1,
          instanceId: "stub",
          pid: process.pid,
          port,
          token: "stub-token",
          startedAt: "2026-11-29T12:00:00.000Z",
          version: "0.0.0",
        }),
      );

      const result = await velltric(dataDirectory, "project", "list");

      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe(
        "The Velltric daemon sent a response that does not match the API contract.\n",
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }, 30_000);
});
