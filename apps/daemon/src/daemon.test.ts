import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dataFiles } from "@velltric/client/node";
import {
  JobId,
  Project,
  ProjectId,
  ProjectName,
  SessionId,
} from "@velltric/core";
import { SqliteWorkspaceDatabase } from "@velltric/infrastructure";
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
    expect(existsSync(join(dataDirectory, "daemon-admin.json"))).toBe(false);
    expect(existsSync(join(dataDirectory, "daemon.lock"))).toBe(false);

    const second = await start(dataDirectory);
    expect(second.instanceId).not.toBe(first.instanceId);
  });

  it("ends open event streams when it stops", async () => {
    const dataDirectory = join(root, "data");
    const daemon = await start(dataDirectory);
    const token = (await readDaemonState(dataDirectory))?.token ?? "";
    const base = `http://127.0.0.1:${String(daemon.port)}/api/v1`;
    const headers = { authorization: `Bearer ${token}` };
    const projectId = (
      (await (
        await fetch(`${base}/projects`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ name: "Streams" }),
        })
      ).json()) as { id: string }
    ).id;
    const events = await fetch(`${base}/events?projectId=${projectId}`, {
      headers,
    });
    const reader = events.body?.getReader();
    const opening = await reader?.read();

    await daemon.stop();
    running.splice(running.indexOf(daemon), 1);

    expect(events.headers.get("content-type")).toBe(
      "text/event-stream; charset=utf-8",
    );
    expect(
      new TextDecoder().decode(opening?.value as Uint8Array | undefined),
    ).toBe(": open\n\n");
    expect((await reader?.read())?.done).toBe(true);
  });

  it("writes a new admin token for each instance, apart from the ordinary token", async () => {
    const dataDirectory = join(root, "data");
    const adminOf = () =>
      JSON.parse(
        readFileSync(join(dataDirectory, "daemon-admin.json"), "utf8"),
      ) as { instanceId: string; adminToken: string };
    const first = await start(dataDirectory);
    const firstAdmin = adminOf();

    expect(firstAdmin.instanceId).toBe(first.instanceId);
    expect(firstAdmin.adminToken).not.toBe(
      (await readDaemonState(dataDirectory))?.token,
    );
    if (process.platform === "linux") {
      expect(
        statSync(join(dataDirectory, "daemon-admin.json")).mode & 0o777,
      ).toBe(0o600);
    }

    await first.stop();
    running.splice(running.indexOf(first), 1);
    await start(dataDirectory);

    expect(adminOf().adminToken).not.toBe(firstAdmin.adminToken);
  });

  it("marks the jobs a previous run left unfinished as interrupted", async () => {
    const dataDirectory = join(root, "data");
    const first = await start(dataDirectory);
    await first.stop();
    running.splice(running.indexOf(first), 1);
    const projectId = ProjectId.from("01890000-0000-7000-8000-00000000000a");
    const jobId = "01890000-0000-7000-a000-000000000001";
    const database = SqliteWorkspaceDatabase.open(
      join(dataDirectory, dataFiles.database),
    );
    try {
      database.projects.add(
        Project.create({ id: projectId, name: ProjectName.from("P") }),
      );
      database.jobs.add({
        id: JobId.from(jobId),
        projectId,
        sessionId: SessionId.from("01890000-0000-7000-9000-000000000001"),
        kind: "scan",
        profile: "quick",
        viewports: ["desktop"],
        section: null,
        state: "running",
        stage: "navigating",
        targetUrl: "https://app.example/",
        createdAt: "2020-01-01T00:00:00.000Z",
        startedAt: "2020-01-01T00:00:01.000Z",
        finishedAt: null,
        result: null,
        error: null,
        limitations: [],
      });
    } finally {
      database.close();
    }

    const second = await start(dataDirectory);
    const state = await readDaemonState(dataDirectory);
    const response = await fetch(
      `http://127.0.0.1:${String(second.port)}/api/v1/jobs/${jobId}`,
      { headers: { authorization: `Bearer ${state?.token ?? ""}` } },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      state: "interrupted",
      stage: "navigating",
      finishedAt: expect.stringMatching(/^\d{4}-/) as unknown,
    });
  });

  it("removes, before serving, evidence content that no record refers to", async () => {
    const dataDirectory = join(root, "data");
    const first = await start(dataDirectory);
    await first.stop();
    running.splice(running.indexOf(first), 1);
    // What a crash between a publication and its record leaves behind.
    const orphan = createHash("sha256").update("orphan").digest("hex");
    const shard = join(
      dataDirectory,
      "artifacts",
      "sha256",
      orphan.slice(0, 2),
    );
    mkdirSync(shard, { recursive: true });
    writeFileSync(join(shard, orphan), "orphan");

    await start(dataDirectory);

    expect(existsSync(join(shard, orphan))).toBe(false);
  });
});
