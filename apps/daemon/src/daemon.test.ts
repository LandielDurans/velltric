import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type RunningDaemon, startDaemon } from "./daemon.js";
import type { LockProbes } from "./runtime/instance-lock.js";
import { readDaemonState } from "./runtime/state-file.js";

const probes: LockProbes = {
  isProcessAlive: () => false,
  answersHealth: () => Promise.resolve(false),
  pause: () => Promise.resolve(),
};

let root: string;
const running: RunningDaemon[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "velltric-daemon-start-"));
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

async function start(dataDirectory: string): Promise<RunningDaemon> {
  const daemon = await startDaemon({
    dataDirectory,
    version: "0.0.0-test",
    platform: process.platform,
    pid: process.pid,
    probes,
  });
  running.push(daemon);
  return daemon;
}

describe("startDaemon", () => {
  it("listens on 127.0.0.1 only and records its port", async () => {
    const dataDirectory = join(root, "data");

    const daemon = await start(dataDirectory);

    expect(daemon.address).toBe("127.0.0.1");
    expect((await readDaemonState(dataDirectory))?.port).toBe(daemon.port);
  });

  it("removes its state and lock when stopped, and can start again", async () => {
    const dataDirectory = join(root, "data");
    const first = await start(dataDirectory);

    await first.stop();
    running.splice(running.indexOf(first), 1);

    expect(existsSync(join(dataDirectory, "daemon.json"))).toBe(false);
    expect(existsSync(join(dataDirectory, "daemon.lock"))).toBe(false);

    const second = await start(dataDirectory);
    expect(second.instanceId).not.toBe(first.instanceId);
  });
});
