import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { daemonStateSchema } from "@velltric/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

describe("velltric command against a real daemon", () => {
  it("manages projects in human and JSON output", async () => {
    const dataDirectory = join(root, "data");
    const token = await startDaemon(dataDirectory);

    const status = await velltric(dataDirectory, "status");
    expect(status.code).toBe(0);
    expect(status.stdout).toMatch(/^Velltric daemon is running: version /);

    const created = await velltric(
      dataDirectory,
      "--json",
      "project",
      "create",
      "Checkout",
    );
    expect(created.code).toBe(0);
    const project = JSON.parse(created.stdout) as { id: string; name: string };
    expect(project.name).toBe("Checkout");

    const listed = await velltric(dataDirectory, "project", "list");
    expect(listed.code).toBe(0);
    expect(listed.stdout).toBe(`${project.id}  Checkout\n`);

    const found = await velltric(
      dataDirectory,
      "--json",
      "project",
      "get",
      project.id,
    );
    expect(JSON.parse(found.stdout)).toStrictEqual(project);

    for (const result of [status, created, listed, found]) {
      expect(result.stdout + result.stderr).not.toContain(token);
    }
  }, 30_000);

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
    expect(missing.stderr).toBe(
      "The project does not exist. (project_not_found)\n",
    );

    const blank = await velltric(dataDirectory, "project", "create", "   ");
    expect(blank.code).toBe(5);
    expect(blank.stderr).toContain("(invalid_project_name)");

    const usage = await velltric(dataDirectory, "project", "create");
    expect(usage.code).toBe(2);
  }, 30_000);

  it("exits with 4 and explains how to start the daemon when none runs", async () => {
    const result = await velltric(join(root, "empty"), "status");

    expect(result.code).toBe(4);
    expect(result.stderr).toContain("No Velltric daemon is running");
    expect(result.stderr).toContain("Start it with");
  }, 30_000);
});
