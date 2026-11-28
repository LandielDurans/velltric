import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  acquireInstanceLock,
  DaemonAlreadyRunningError,
  type LockProbes,
  type LockRecord,
  releaseInstanceLock,
} from "./instance-lock.js";
import { type DaemonState, writeDaemonState } from "./state-file.js";

const owner: LockRecord = { pid: 1111, instanceId: "instance-owner" };
const newcomer: LockRecord = { pid: 2222, instanceId: "instance-newcomer" };

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "velltric-daemon-lock-"));
});

afterEach(() => {
  rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
});

function probes(options: {
  alive: readonly number[];
  healthy?: boolean;
}): LockProbes {
  return {
    isProcessAlive: (pid) => options.alive.includes(pid),
    answersHealth: () => Promise.resolve(options.healthy ?? false),
    pause: () => Promise.resolve(),
  };
}

function lockContent(): unknown {
  return JSON.parse(readFileSync(join(directory, "daemon.lock"), "utf8"));
}

function ownerState(instanceId = owner.instanceId): DaemonState {
  return {
    schemaVersion: 1,
    instanceId,
    pid: owner.pid,
    port: 43210,
    token: "owner-token",
    startedAt: "2026-11-28T12:00:00.000Z",
    version: "0.0.0",
  };
}

describe("instance lock", () => {
  it("is created when none exists", async () => {
    await acquireInstanceLock(directory, owner, probes({ alive: [] }));

    expect(lockContent()).toStrictEqual(owner);
  });

  it("takes over a lock whose process is not alive", async () => {
    writeFileSync(join(directory, "daemon.lock"), JSON.stringify(owner));
    await writeDaemonState(directory, ownerState());

    await acquireInstanceLock(directory, newcomer, probes({ alive: [] }));

    expect(lockContent()).toStrictEqual(newcomer);
    expect(() => readFileSync(join(directory, "daemon.json"))).toThrow();
  });

  it("refuses to start while a live instance answers health", async () => {
    writeFileSync(join(directory, "daemon.lock"), JSON.stringify(owner));
    await writeDaemonState(directory, ownerState());

    await expect(
      acquireInstanceLock(
        directory,
        newcomer,
        probes({ alive: [owner.pid], healthy: true }),
      ),
    ).rejects.toThrow(DaemonAlreadyRunningError);
    expect(lockContent()).toStrictEqual(owner);
  });

  it("takes over a live process that does not answer health", async () => {
    writeFileSync(join(directory, "daemon.lock"), JSON.stringify(owner));
    await writeDaemonState(directory, ownerState());

    await acquireInstanceLock(
      directory,
      newcomer,
      probes({ alive: [owner.pid], healthy: false }),
    );

    expect(lockContent()).toStrictEqual(newcomer);
  });

  it("takes over when the state belongs to another instance (reused pid)", async () => {
    writeFileSync(join(directory, "daemon.lock"), JSON.stringify(owner));
    await writeDaemonState(directory, ownerState("some-other-instance"));

    await acquireInstanceLock(
      directory,
      newcomer,
      probes({ alive: [owner.pid], healthy: true }),
    );

    expect(lockContent()).toStrictEqual(newcomer);
  });

  it("takes over a live process that never writes its state", async () => {
    writeFileSync(join(directory, "daemon.lock"), JSON.stringify(owner));

    await acquireInstanceLock(
      directory,
      newcomer,
      probes({ alive: [owner.pid] }),
    );

    expect(lockContent()).toStrictEqual(newcomer);
  });

  it("takes over an unreadable lock", async () => {
    writeFileSync(join(directory, "daemon.lock"), "{");

    await acquireInstanceLock(directory, newcomer, probes({ alive: [] }));

    expect(lockContent()).toStrictEqual(newcomer);
  });

  it("is released only by the instance that holds it", async () => {
    await acquireInstanceLock(directory, owner, probes({ alive: [] }));

    await releaseInstanceLock(directory, newcomer);
    expect(lockContent()).toStrictEqual(owner);

    await releaseInstanceLock(directory, owner);
    expect(() => readFileSync(join(directory, "daemon.lock"))).toThrow();
  });
});
