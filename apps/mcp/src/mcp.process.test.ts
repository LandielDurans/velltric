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

async function connectAdapter(dataDirectory: string): Promise<Client> {
  const client = new Client({ name: "process-test", version: "0.0.0" });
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

  it("reports a missing daemon as a tool error", async () => {
    const client = await connectAdapter(join(root, "empty"));

    const result = await client.callTool({
      name: "velltric_status",
      arguments: {},
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(
      "No Velltric daemon is running",
    );
  }, 30_000);

  it("writes only protocol messages to stdout and a start line to stderr", async () => {
    const adapter = spawn(
      process.execPath,
      [mcpEntry, "--data-dir", join(root, "empty")],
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

    for (
      let attempt = 0;
      attempt < 200 && !stdout.includes('"id":2');
      attempt += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const exited = new Promise((resolve) => adapter.once("exit", resolve));
    adapter.stdin.end();
    await exited;

    const lines = stdout.split("\n").filter((line) => line.length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    }
    expect(stderr).toMatch(/^Velltric MCP adapter \S+ serving on stdio\.\n$/);
  }, 30_000);
});
