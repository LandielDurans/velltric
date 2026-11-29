import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";

import { startDaemon } from "./daemon.js";
import { resolveDataDirectory } from "./runtime/data-directory.js";
import { DaemonAlreadyRunningError } from "./runtime/instance-lock.js";
import type { DaemonState } from "./runtime/state-file.js";

/** Exit codes of the daemon process. */
const exitCodes = {
  success: 0,
  failure: 1,
  usage: 2,
  alreadyRunning: 3,
} as const;

function readVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );

  return typeof manifest === "object" &&
    manifest !== null &&
    "version" in manifest &&
    typeof manifest.version === "string"
    ? manifest.version
    : "unknown";
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

async function answersHealth(state: DaemonState): Promise<boolean> {
  try {
    const response = await fetch(
      `http://127.0.0.1:${String(state.port)}/api/v1/health`,
      { signal: AbortSignal.timeout(1000) },
    );
    const body: unknown = await response.json();

    return (
      response.ok &&
      typeof body === "object" &&
      body !== null &&
      "instanceId" in body &&
      body.instanceId === state.instanceId
    );
  } catch {
    return false;
  }
}

async function main(): Promise<number> {
  let option: string | undefined;

  try {
    const { values } = parseArgs({
      options: { "data-dir": { type: "string" } },
      strict: true,
      allowPositionals: false,
    });
    option = values["data-dir"];
  } catch {
    process.stderr.write("Usage: velltric-daemon [--data-dir <path>]\n");
    return exitCodes.usage;
  }

  const dataDirectory = resolveDataDirectory({
    option,
    environment: process.env,
    platform: process.platform,
    homeDirectory: homedir(),
    currentDirectory: process.cwd(),
  });

  let daemon;
  try {
    daemon = await startDaemon({
      dataDirectory,
      version: readVersion(),
      platform: process.platform,
      pid: process.pid,
      probes: {
        isProcessAlive,
        answersHealth,
        pause: (milliseconds) =>
          new Promise((resolve) => setTimeout(resolve, milliseconds)),
      },
    });
  } catch (error) {
    if (error instanceof DaemonAlreadyRunningError) {
      process.stderr.write(`${error.message}\n`);
      return exitCodes.alreadyRunning;
    }

    throw error;
  }

  process.stderr.write(
    `Velltric daemon started: pid ${String(process.pid)}, port ${String(daemon.port)}, data directory ${dataDirectory}\n`,
  );

  const running = daemon;
  let stopping: Promise<void> | undefined;
  const stop = (): void => {
    stopping ??= running.stop().then(
      () => {
        process.stderr.write("Velltric daemon stopped.\n");
        process.exit(exitCodes.success);
      },
      () => {
        process.exit(exitCodes.failure);
      },
    );
  };

  const signals: NodeJS.Signals[] =
    process.platform === "win32"
      ? ["SIGINT", "SIGTERM", "SIGBREAK"]
      : ["SIGINT", "SIGTERM"];
  for (const signal of signals) {
    process.on(signal, stop);
  }

  return exitCodes.success;
}

main().then(
  (code) => {
    if (code !== exitCodes.success) {
      process.exitCode = code;
    }
  },
  (error: unknown) => {
    const message =
      error instanceof Error && error.name !== "Error"
        ? `${error.name}: ${error.message}`
        : "The daemon failed to start.";
    process.stderr.write(`${message}\n`);
    process.exitCode = exitCodes.failure;
  },
);
