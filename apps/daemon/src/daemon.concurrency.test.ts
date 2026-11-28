import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type RunningDaemon, startDaemon } from "./daemon.js";
import {
  DaemonAlreadyRunningError,
  type LockProbes,
} from "./runtime/instance-lock.js";
import { readDaemonState } from "./runtime/state-file.js";

/** A process identifier that the probes report as not alive. */
const deadPid = 2_147_483_000;

// Real health checks and real waiting, so a starting instance gets the same
// grace period as in production; only the dead process is simulated.
const probes: LockProbes = {
  isProcessAlive: (pid) => pid !== deadPid,
  answersHealth: async (state) => {
    try {
      const response = await fetch(
        `http://127.0.0.1:${String(state.port)}/api/v1/health`,
        { signal: AbortSignal.timeout(1000) },
      );
      const body = (await response.json()) as { instanceId?: unknown };
      return body.instanceId === state.instanceId;
    } catch {
      return false;
    }
  },
  pause: (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

let root: string;
const running: RunningDaemon[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "velltric-daemon-race-"));
});

afterEach(async () => {
  for (const daemon of running.splice(0)) {
    await daemon.stop();
  }

  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
});

function describeFailure(reason: unknown): string {
  if (reason instanceof DaemonAlreadyRunningError) {
    return "already running";
  }

  if (reason instanceof Error) {
    const details = Object.entries(reason)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(" ");
    return `${reason.name}: ${reason.message} [${details}] ${reason.stack ?? ""}`;
  }

  return String(reason);
}

function start(dataDirectory: string): Promise<RunningDaemon> {
  return startDaemon({
    dataDirectory,
    version: "0.0.0-test",
    platform: process.platform,
    pid: process.pid,
    probes,
  }).then((daemon) => {
    running.push(daemon);
    return daemon;
  });
}

describe("concurrent starts over a stale lock", () => {
  it("let exactly one instance run, and it owns both files", async () => {
    for (let round = 0; round < 10; round += 1) {
      const dataDirectory = join(root, `data-${String(round)}`);
      await start(dataDirectory).then((daemon) => daemon.stop());
      running.splice(0);
      writeFileSync(
        join(dataDirectory, "daemon.lock"),
        JSON.stringify({ pid: deadPid, instanceId: "stale-instance" }),
      );

      const results = await Promise.allSettled([
        start(dataDirectory),
        start(dataDirectory),
        start(dataDirectory),
      ]);
      const winners = results.filter((result) => result.status === "fulfilled");
      const losers = results.filter((result) => result.status === "rejected");

      expect(winners).toHaveLength(1);
      // Describe unexpected failures fully, so a platform-specific error
      // names its system call and paths in the test report.
      expect(
        losers.map((loser) => describeFailure(loser.reason)),
      ).toStrictEqual(losers.map(() => "already running"));

      const [winner] = running;
      const lock = JSON.parse(
        readFileSync(join(dataDirectory, "daemon.lock"), "utf8"),
      ) as { instanceId: string };
      expect(lock.instanceId).toBe(winner?.instanceId);
      expect((await readDaemonState(dataDirectory))?.instanceId).toBe(
        winner?.instanceId,
      );

      await winner?.stop();
      running.splice(0);
      expect(existsSync(join(dataDirectory, "daemon.json"))).toBe(false);
      expect(existsSync(join(dataDirectory, "daemon.lock"))).toBe(false);
    }
  }, 120_000);
});
