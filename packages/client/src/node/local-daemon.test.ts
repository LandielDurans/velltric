import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { connectToLocalDaemon, DaemonNotRunningError } from "./local-daemon.js";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "velltric-client-node-"));
});

afterEach(() => {
  rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
});

const validState = {
  schemaVersion: 1,
  instanceId: "01890000-0000-7000-8000-000000000001",
  pid: 4321,
  port: 43210,
  token: "node-entry-token",
  startedAt: "2026-11-29T12:00:00.000Z",
  version: "0.0.0",
};

describe("connectToLocalDaemon", () => {
  it("builds a client from a valid daemon.json", async () => {
    writeFileSync(join(directory, "daemon.json"), JSON.stringify(validState));

    const connection = await connectToLocalDaemon({ dataDirectory: directory });

    expect(connection.dataDirectory).toBe(directory);
    expect(connection.port).toBe(43210);
    expect(connection.instanceId).toBe(validState.instanceId);
  });

  it.each([
    ["missing", undefined],
    ["not JSON", "{"],
    [
      "of another schema version",
      JSON.stringify({ ...validState, schemaVersion: 2 }),
    ],
  ])(
    "reports no running daemon when daemon.json is %s",
    async (_description, content) => {
      if (content !== undefined) {
        writeFileSync(join(directory, "daemon.json"), content);
      }

      const error = await connectToLocalDaemon({
        dataDirectory: directory,
      }).then(
        () => undefined,
        (failure: unknown) => failure,
      );

      expect(error).toBeInstanceOf(DaemonNotRunningError);
      expect(error).toHaveProperty("dataDirectory", directory);
      expect(String(error)).not.toContain(validState.token);
    },
  );
});
