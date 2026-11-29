import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AdminCredentialUnavailableError,
  connectToLocalDaemon,
  connectToLocalDaemonAsAdmin,
  DaemonNotRunningError,
} from "./local-daemon.js";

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

  it("sends requests to 127.0.0.1 on the recorded port with the recorded token", async () => {
    const received: {
      url?: string | undefined;
      host?: string | undefined;
      authorization?: string | undefined;
    } = {};
    const server = createServer((request, response) => {
      received.url = request.url;
      received.host = request.headers.host;
      received.authorization = request.headers.authorization;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ projects: [] }));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const { port } = server.address() as AddressInfo;
      writeFileSync(
        join(directory, "daemon.json"),
        JSON.stringify({ ...validState, port }),
      );

      const { client } = await connectToLocalDaemon({
        dataDirectory: directory,
      });
      await client.listProjects();

      expect(received).toStrictEqual({
        url: "/api/v1/projects",
        host: `127.0.0.1:${String(port)}`,
        authorization: `Bearer ${validState.token}`,
      });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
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

describe("connectToLocalDaemonAsAdmin", () => {
  const admin = {
    schemaVersion: 1,
    instanceId: validState.instanceId,
    adminToken: "node-entry-admin-token",
  };

  async function authorizationSent(
    connect: typeof connectToLocalDaemon,
  ): Promise<string | undefined> {
    let authorization: string | undefined;
    const server = createServer((request, response) => {
      authorization = request.headers.authorization;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ projects: [] }));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const { port } = server.address() as AddressInfo;
      writeFileSync(
        join(directory, "daemon.json"),
        JSON.stringify({ ...validState, port }),
      );
      const { client } = await connect({ dataDirectory: directory });
      await client.listProjects();
      return authorization;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it("sends the admin token, while the ordinary connection does not", async () => {
    writeFileSync(join(directory, "daemon-admin.json"), JSON.stringify(admin));

    expect(await authorizationSent(connectToLocalDaemonAsAdmin)).toBe(
      `Bearer ${admin.adminToken}`,
    );
    expect(await authorizationSent(connectToLocalDaemon)).toBe(
      `Bearer ${validState.token}`,
    );
  });

  it.each([
    ["missing", undefined],
    ["not JSON", "{"],
    [
      "of another instance",
      JSON.stringify({ ...admin, instanceId: "another-instance" }),
    ],
    [
      "of another schema version",
      JSON.stringify({ ...admin, schemaVersion: 2 }),
    ],
  ])(
    "refuses when daemon-admin.json is %s, without echoing a token",
    async (_description, content) => {
      writeFileSync(join(directory, "daemon.json"), JSON.stringify(validState));
      if (content !== undefined) {
        writeFileSync(join(directory, "daemon-admin.json"), content);
      }

      const error = await connectToLocalDaemonAsAdmin({
        dataDirectory: directory,
      }).then(
        () => undefined,
        (failure: unknown) => failure,
      );

      expect(error).toBeInstanceOf(AdminCredentialUnavailableError);
      expect(String(error)).not.toContain(validState.token);
      expect(String(error)).not.toContain(admin.adminToken);
    },
  );

  it("reports no running daemon when daemon.json is missing", async () => {
    writeFileSync(join(directory, "daemon-admin.json"), JSON.stringify(admin));

    await expect(
      connectToLocalDaemonAsAdmin({ dataDirectory: directory }),
    ).rejects.toBeInstanceOf(DaemonNotRunningError);
  });
});
