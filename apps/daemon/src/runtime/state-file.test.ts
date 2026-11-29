import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type DaemonState,
  readDaemonState,
  removeDaemonAdminStateOf,
  removeDaemonStateOf,
  writeDaemonAdminState,
  writeDaemonState,
} from "./state-file.js";

const state: DaemonState = {
  schemaVersion: 1,
  instanceId: "01890000-0000-7000-8000-000000000001",
  pid: 4321,
  port: 43210,
  token: "test-token-value",
  startedAt: "2026-11-28T12:00:00.000Z",
  version: "0.0.0",
};

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "velltric-daemon-state-"));
});

afterEach(() => {
  rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
});

describe("daemon state file", () => {
  it("writes the state and reads it back", async () => {
    await writeDaemonState(directory, state);

    expect(await readDaemonState(directory)).toStrictEqual(state);
  });

  it("leaves no temporary file behind", async () => {
    await writeDaemonState(directory, state);
    await writeDaemonState(directory, { ...state, port: 43211 });

    expect(readdirSync(directory)).toStrictEqual(["daemon.json"]);
    expect((await readDaemonState(directory))?.port).toBe(43211);
  });

  it.runIf(process.platform === "linux")(
    "replaces the file instead of rewriting it in place",
    async () => {
      await writeDaemonState(directory, state);
      const before = statSync(join(directory, "daemon.json")).ino;

      await writeDaemonState(directory, { ...state, port: 43211 });

      expect(statSync(join(directory, "daemon.json")).ino).not.toBe(before);
    },
  );

  it.runIf(process.platform === "linux")(
    "is readable by its owner only on Linux",
    async () => {
      await writeDaemonState(directory, state);

      expect(statSync(join(directory, "daemon.json")).mode & 0o777).toBe(0o600);
    },
  );

  it("reads a missing file as no state", async () => {
    expect(await readDaemonState(directory)).toBeUndefined();
  });

  it.each([
    ["truncated JSON", '{"schemaVersion": 1, "pid"'],
    ["another schema version", JSON.stringify({ ...state, schemaVersion: 2 })],
    ["an unexpected field", JSON.stringify({ ...state, extra: true })],
  ])("reads %s as no state", async (_description, content) => {
    writeFileSync(join(directory, "daemon.json"), content);

    expect(await readDaemonState(directory)).toBeUndefined();
  });

  it("is removed by its own instance, and tolerates a missing file", async () => {
    await writeDaemonState(directory, state);

    await removeDaemonStateOf(directory, state.instanceId);
    await removeDaemonStateOf(directory, state.instanceId);

    expect(readdirSync(directory)).toStrictEqual([]);
  });

  it("is not removed by another instance", async () => {
    await writeDaemonState(directory, state);

    await removeDaemonStateOf(directory, "another-instance");

    expect(await readDaemonState(directory)).toStrictEqual(state);
  });

  it("is removed by anyone when it is not a valid state", async () => {
    writeFileSync(join(directory, "daemon.json"), "{");

    await removeDaemonStateOf(directory, "another-instance");

    expect(readdirSync(directory)).toStrictEqual([]);
  });
});

describe("daemon admin state file", () => {
  const admin = {
    schemaVersion: 1 as const,
    instanceId: state.instanceId,
    adminToken: "admin-token-value",
  };

  it("is written atomically, leaving only the file", async () => {
    await writeDaemonAdminState(directory, admin);

    expect(readdirSync(directory)).toStrictEqual(["daemon-admin.json"]);
    expect(
      JSON.parse(readFileSync(join(directory, "daemon-admin.json"), "utf8")),
    ).toStrictEqual(admin);
  });

  it.runIf(process.platform === "linux")(
    "is readable by its owner only on Linux",
    async () => {
      await writeDaemonAdminState(directory, admin);

      expect(statSync(join(directory, "daemon-admin.json")).mode & 0o777).toBe(
        0o600,
      );
    },
  );

  it("is removed by its own instance only, or when it is not valid", async () => {
    await writeDaemonAdminState(directory, admin);

    await removeDaemonAdminStateOf(directory, "another-instance");
    expect(readdirSync(directory)).toStrictEqual(["daemon-admin.json"]);

    await removeDaemonAdminStateOf(directory, admin.instanceId);
    await removeDaemonAdminStateOf(directory, admin.instanceId);
    expect(readdirSync(directory)).toStrictEqual([]);

    writeFileSync(join(directory, "daemon-admin.json"), "{");
    await removeDaemonAdminStateOf(directory, "another-instance");
    expect(readdirSync(directory)).toStrictEqual([]);
  });
});
