import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { type DaemonState, daemonStateSchema } from "@velltric/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Both entry points are built before tests by `pnpm run check`.
const mcpEntry = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const daemonEntry = fileURLToPath(
  new URL("../../daemon/dist/main.js", import.meta.url),
);

let root: string;
const processes: ChildProcess[] = [];
const clients: Client[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "velltric-mcp-process-"));
});

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.close();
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
): Promise<DaemonState> {
  processes.push(
    spawn(process.execPath, [daemonEntry, "--data-dir", dataDirectory], {
      stdio: "ignore",
    }),
  );
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const state = readState(dataDirectory);
    if (state !== undefined && state.instanceId !== previous) {
      return state;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The daemon did not start in time.");
}

async function connectAdapter(
  dataDirectory: string,
  era: "2025" | "2026-07-28" = "2025",
): Promise<Client> {
  const client = new Client(
    { name: "process-test", version: "0.0.0" },
    era === "2025"
      ? {}
      : { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [mcpEntry, "--data-dir", dataDirectory],
      stderr: "ignore",
    }),
  );
  clients.push(client);
  return client;
}

function textOf(result: { content?: unknown }): string {
  const blocks = (result.content ?? []) as { text?: string }[];
  return blocks.map((block) => block.text ?? "").join("\n");
}

describe("velltric-mcp over STDIO against a real daemon", () => {
  it("serves every tool through the daemon API", async () => {
    const dataDirectory = join(root, "data");
    const state = await startDaemon(dataDirectory);
    const client = await connectAdapter(dataDirectory);

    const status = await client.callTool({
      name: "velltric_status",
      arguments: {},
    });
    expect(status.structuredContent).toMatchObject({
      status: "ok",
      instanceId: state.instanceId,
      capabilities: {
        scanProfiles: ["quick", "deep", "custom"],
        profileViewports: { quick: ["desktop"] },
        events: true,
      },
    });

    const created = await client.callTool({
      name: "velltric_project_create",
      arguments: { name: "  Checkout  " },
    });
    const project = created.structuredContent as { id: string; name: string };
    expect(project.name).toBe("Checkout");

    const listed = await client.callTool({
      name: "velltric_project_list",
      arguments: {},
    });
    expect(listed.structuredContent).toStrictEqual({ projects: [project] });

    const found = await client.callTool({
      name: "velltric_project_get",
      arguments: { id: project.id },
    });
    expect(found.structuredContent).toStrictEqual(project);

    const invalid = await client.callTool({
      name: "velltric_project_get",
      arguments: { id: "NOPE" },
    });
    expect(invalid.isError).toBe(true);

    for (const result of [status, created, listed, found, invalid]) {
      expect(JSON.stringify(result)).not.toContain(state.token);
    }
  }, 60_000);

  it("registers and lists references through the daemon API", async () => {
    const dataDirectory = join(root, "data");
    await startDaemon(dataDirectory);
    const client = await connectAdapter(dataDirectory);
    const created = await client.callTool({
      name: "velltric_project_create",
      arguments: { name: "With references" },
    });
    const projectId = (created.structuredContent as { id: string }).id;

    const primary = await client.callTool({
      name: "velltric_reference_add",
      arguments: {
        projectId,
        url: "https://App.Example.com/home",
        role: "primary",
      },
    });
    const second = await client.callTool({
      name: "velltric_reference_add",
      arguments: { projectId, url: "https://b.example/", role: "primary" },
    });
    const invalid = await client.callTool({
      name: "velltric_reference_add",
      arguments: { projectId, url: "https://a.example/?token=secret-value" },
    });
    const listed = await client.callTool({
      name: "velltric_reference_list",
      arguments: { projectId },
    });

    expect(primary.structuredContent).toMatchObject({
      projectId,
      role: "primary",
      url: "https://app.example.com/home",
    });
    expect(second.isError).toBe(true);
    expect(textOf(second)).toContain("(primary_reference_exists)");
    expect(invalid.isError).toBe(true);
    expect(textOf(invalid)).toContain("(invalid_reference_url)");
    expect(textOf(invalid)).not.toContain("secret-value");
    expect(listed.structuredContent).toMatchObject({
      references: [{ role: "primary", url: "https://app.example.com/home" }],
    });
  }, 60_000);

  it("serves the 2026-07-28 protocol revision over STDIO", async () => {
    const dataDirectory = join(root, "data");
    await startDaemon(dataDirectory);
    const client = await connectAdapter(dataDirectory, "2026-07-28");

    const result = await client.callTool({
      name: "velltric_project_list",
      arguments: {},
    });

    expect(client.getProtocolEra()).toBe("modern");
    expect(result.structuredContent).toStrictEqual({ projects: [] });
  }, 60_000);

  it("keeps working after the daemon restarts with a new port and token", async () => {
    const dataDirectory = join(root, "data");
    const first = await startDaemon(dataDirectory);
    const client = await connectAdapter(dataDirectory);
    await client.callTool({
      name: "velltric_project_create",
      arguments: { name: "Before" },
    });

    const [daemon] = processes;
    if (daemon !== undefined) {
      await stop(daemon);
    }
    const stopped = await client.callTool({
      name: "velltric_project_list",
      arguments: {},
    });
    expect(stopped.isError).toBe(true);

    const second = await startDaemon(dataDirectory, first.instanceId);
    expect(second.token).not.toBe(first.token);

    const listed = await client.callTool({
      name: "velltric_project_list",
      arguments: {},
    });
    expect(listed.isError ?? false).toBe(false);
    expect(listed.structuredContent).toMatchObject({
      projects: [{ name: "Before" }],
    });
  }, 60_000);

  it("reports a missing daemon as a tool error with the start command", async () => {
    const dataDirectory = join(root, "empty");
    const client = await connectAdapter(dataDirectory);

    const result = await client.callTool({
      name: "velltric_status",
      arguments: {},
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `No Velltric daemon is running with the data directory ${dataDirectory}. Start it with: node "${daemonEntry}" --data-dir "${dataDirectory}"`,
    );
  }, 30_000);

  it("writes only protocol messages to stdout, tool calls included", async () => {
    const dataDirectory = join(root, "data");
    const state = await startDaemon(dataDirectory);
    const adapter = spawn(
      process.execPath,
      [mcpEntry, "--data-dir", dataDirectory],
      {
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    processes.push(adapter);
    let stdout = "";
    let stderr = "";
    adapter.stdout
      .setEncoding("utf8")
      .on("data", (chunk: string) => (stdout += chunk));
    adapter.stderr
      .setEncoding("utf8")
      .on("data", (chunk: string) => (stderr += chunk));

    const send = (message: unknown): void => {
      adapter.stdin.write(`${JSON.stringify(message)}\n`);
    };
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "raw", version: "0.0.0" },
      },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "velltric_project_create", arguments: { name: "Raw" } },
    });
    send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "velltric_project_get", arguments: { id: "NOPE" } },
    });

    // The two tool calls run at once and may answer in either order: wait
    // for both before closing the adapter's input.
    for (
      let attempt = 0;
      attempt < 400 &&
      !(stdout.includes('"id":3') && stdout.includes('"id":4'));
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const exited = new Promise((resolve) => adapter.once("exit", resolve));
    adapter.stdin.end();
    await exited;

    const messages = stdout
      .split("\n")
      .filter((line) => line.length > 0)
      .map(
        (line) =>
          JSON.parse(line) as {
            jsonrpc: string;
            id?: number;
            result?: { isError?: boolean };
          },
      );
    for (const message of messages) {
      expect(message.jsonrpc).toBe("2.0");
    }
    expect(
      messages.map((message) => message.id).toSorted((a = 0, b = 0) => a - b),
    ).toStrictEqual([1, 2, 3, 4]);
    const answer = (id: number) =>
      messages.find((message) => message.id === id)?.result;
    expect(answer(3)?.isError ?? false).toBe(false);
    expect(answer(4)?.isError).toBe(true);
    expect(stderr).toMatch(/^Velltric MCP adapter \S+ serving on stdio\.\n$/);
    expect(stdout + stderr).not.toContain(state.token);
  }, 30_000);
});
