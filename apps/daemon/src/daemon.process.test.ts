import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { daemonStateSchema, type DaemonState } from "./runtime/state-file.js";

// The process tests run the built entry point; `pnpm run check` builds first.
const entryPoint = fileURLToPath(new URL("../dist/main.js", import.meta.url));

let root: string;
const children: ChildProcess[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "velltric-daemon-process-"));
});

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await exitOf(child);
    }
  }

  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
});

function startDaemonProcess(dataDirectory: string): ChildProcess {
  const child = spawn(
    process.execPath,
    [entryPoint, "--data-dir", dataDirectory],
    {
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  children.push(child);
  return child;
}

function exitOf(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode);
  }

  return new Promise((resolve) => {
    child.once("exit", (code) => {
      resolve(code);
    });
  });
}

async function waitForState(
  dataDirectory: string,
  previousInstance?: string,
): Promise<DaemonState> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const state = daemonStateSchema.parse(
        JSON.parse(readFileSync(join(dataDirectory, "daemon.json"), "utf8")),
      );

      if (state.instanceId !== previousInstance) {
        return state;
      }
    } catch {
      // Not written yet.
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error("The daemon did not write its state file in time.");
}

function api(
  state: DaemonState,
  path: string,
  body?: unknown,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${String(state.port)}/api/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${state.token}`,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("daemon process", () => {
  it("serves the project API with its token and refuses a second instance", async () => {
    const dataDirectory = join(root, "data");
    const daemon = startDaemonProcess(dataDirectory);
    const state = await waitForState(dataDirectory);

    expect(state.pid).toBe(daemon.pid);

    const health = await fetch(
      `http://localhost:${String(state.port)}/api/v1/health`,
    );
    expect(await health.json()).toStrictEqual({
      status: "ok",
      instanceId: state.instanceId,
      version: state.version,
    });

    const created = await api(state, "/projects", {
      name: "Checkout redesign",
    });
    expect(created.status).toBe(201);

    const listed = (await (await api(state, "/projects")).json()) as {
      projects: { name: string }[];
    };
    expect(listed.projects.map((project) => project.name)).toStrictEqual([
      "Checkout redesign",
    ]);

    const unauthorized = await fetch(
      `http://127.0.0.1:${String(state.port)}/api/v1/projects`,
    );
    expect(unauthorized.status).toBe(401);

    const second = startDaemonProcess(dataDirectory);
    expect(await exitOf(second)).toBe(3);
  }, 30_000);

  it.runIf(process.platform === "linux").each(["SIGINT", "SIGTERM"] as const)(
    "creates private files and removes them on %s",
    async (signal) => {
      const dataDirectory = join(root, "data");
      const daemon = startDaemonProcess(dataDirectory);
      await waitForState(dataDirectory);

      expect(statSync(dataDirectory).mode & 0o777).toBe(0o700);
      expect(statSync(join(dataDirectory, "daemon.json")).mode & 0o777).toBe(
        0o600,
      );

      daemon.kill(signal);

      expect(await exitOf(daemon)).toBe(0);
      expect(existsSync(join(dataDirectory, "daemon.json"))).toBe(false);
      expect(existsSync(join(dataDirectory, "daemon.lock"))).toBe(false);
      expect(existsSync(join(dataDirectory, "velltric.db"))).toBe(true);
    },
    30_000,
  );

  it("takes over the lock of a daemon that was killed", async () => {
    const dataDirectory = join(root, "data");
    const first = startDaemonProcess(dataDirectory);
    const firstState = await waitForState(dataDirectory);
    await api(firstState, "/projects", { name: "Survives the crash" });

    first.kill("SIGKILL");
    await exitOf(first);
    expect(existsSync(join(dataDirectory, "daemon.lock"))).toBe(true);

    startDaemonProcess(dataDirectory);
    const secondState = await waitForState(
      dataDirectory,
      firstState.instanceId,
    );
    const listed = (await (await api(secondState, "/projects")).json()) as {
      projects: { name: string }[];
    };

    expect(secondState.instanceId).not.toBe(firstState.instanceId);
    expect(listed.projects.map((project) => project.name)).toStrictEqual([
      "Survives the crash",
    ]);
  }, 30_000);
});
