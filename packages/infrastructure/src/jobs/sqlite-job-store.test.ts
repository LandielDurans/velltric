import {
  type Job,
  JobId,
  Project,
  ProjectId,
  ProjectName,
  ProjectNotFoundError,
  SessionId,
  transition,
} from "@velltric/core";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { SqliteWorkspaceDatabase } from "../workspace/sqlite-workspace-database.js";
import { StoredJobIntegrityError } from "./stored-job-integrity-error.js";

const projectA = "01890000-0000-7000-8000-00000000000a";
const projectB = "01890000-0000-7000-8000-00000000000b";
const id = (number: number) =>
  `01890000-0000-7000-a000-${String(number).padStart(12, "0")}`;
const at = (second: number) =>
  new Date(Date.UTC(2026, 10, 30, 12, 0, second)).toISOString();

const handles: { close(): unknown }[] = [];
const directories: string[] = [];
afterEach(() => {
  // Connections close before their directory goes: Windows refuses to
  // remove an open database file.
  for (const handle of handles.splice(0)) handle.close();
  for (const directory of directories.splice(0)) {
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  }
});

function open(location = ":memory:") {
  const database = SqliteWorkspaceDatabase.open(location);
  handles.push(database);
  return database;
}

function setup(location?: string) {
  const database = open(location);
  for (const project of [projectA, projectB]) {
    database.projects.add(
      Project.create({
        id: ProjectId.from(project),
        name: ProjectName.from("P"),
      }),
    );
  }
  return database;
}

function queued(number: number, project = projectA, second = number): Job {
  return {
    id: JobId.from(id(number)),
    projectId: ProjectId.from(project),
    sessionId: SessionId.from("01890000-0000-7000-9000-000000000001"),
    kind: "scan",
    profile: "deep",
    viewports: ["mobile", "tablet", "desktop"],
    section: null,
    state: "queued",
    stage: null,
    targetUrl: "https://app.example/app",
    createdAt: at(second),
    startedAt: null,
    finishedAt: null,
    result: null,
    error: null,
    limitations: [],
  };
}

/** A job that ran and ended partial, with a result. */
function partial(number: number): Job {
  const running = transition(queued(number), "running", {
    stage: "navigating",
    startedAt: at(30),
  });
  return transition({ ...running, stage: "capturing" }, "partial", {
    finishedAt: at(40),
    result: {
      captures: [
        {
          viewport: "mobile",
          url: "https://app.example/app/home",
          status: 200,
          blockedRequests: 0,
          blockedOrigins: [],
          snapshotId: id(501),
          blueprintId: id(601),
        },
        {
          viewport: "desktop",
          url: "https://app.example/app/home",
          status: 200,
          blockedRequests: 1,
          blockedOrigins: ["https://fonts.example"],
          snapshotId: id(500),
          blueprintId: null,
        },
      ],
    },
    limitations: ["blueprint_not_derived", "viewport_failed"],
  });
}

describe("SqliteJobStore", () => {
  it("adds a job, saves its changes and reads it back as written", () => {
    const store = setup().jobs;
    const job = queued(1);

    store.add(job);
    const ended = partial(1);
    store.save(ended);

    expect(store.find(job.id)).toStrictEqual(ended);
    expect(store.find(JobId.from(id(99)))).toBeUndefined();
  });

  it("keeps the section of a job through its changes", () => {
    const store = setup().jobs;
    const job = { ...queued(1), section: "#pricing > .card" };

    store.add(job);
    store.save({ ...partial(1), section: "#pricing > .card" });

    expect(store.find(job.id)?.section).toBe("#pricing > .card");
    expect(store.find(job.id)).toStrictEqual({
      ...partial(1),
      section: "#pricing > .card",
    });
  });

  it("lists a project's jobs newest first, up to the limit, and no other project's", () => {
    const store = setup().jobs;
    for (const number of [1, 3, 2]) store.add(queued(number));
    store.add(queued(4, projectB));

    expect(
      store.list(ProjectId.from(projectA), 2).map((job) => job.id.value),
    ).toStrictEqual([id(3), id(2)]);
    expect(store.list(ProjectId.from(projectB), 10)).toHaveLength(1);
  });

  it("refuses a job of a missing project, a duplicate, and saving one never added", () => {
    const store = setup().jobs;
    store.add(queued(1));

    expect(() => {
      store.add(queued(2, "01890000-0000-7000-8000-00000000000f"));
    }).toThrow(ProjectNotFoundError);
    expect(() => {
      store.add(queued(1));
    }).toThrow();
    expect(() => {
      store.save(queued(3));
    }).toThrow(TypeError);
  });

  it("interrupts every unfinished job, and only those", () => {
    const store = setup().jobs;
    const waiting = queued(1);
    const running = transition(queued(2), "running", {
      stage: "navigating",
      startedAt: at(10),
    });
    const cancelling = transition(
      transition(queued(3), "running", {
        stage: "capturing",
        startedAt: at(10),
      }),
      "cancelling",
    );
    const done = partial(4);
    for (const job of [waiting, running, cancelling]) store.add(job);
    store.add(queued(4));
    store.save(done);

    expect(store.interruptUnfinished(at(50))).toBe(3);
    expect(
      [1, 2, 3, 4].map((number) => {
        const job = store.find(JobId.from(id(number)));
        return [job?.state, job?.finishedAt, job?.stage];
      }),
    ).toStrictEqual([
      ["interrupted", at(50), null],
      ["interrupted", at(50), "navigating"],
      ["interrupted", at(50), "capturing"],
      ["partial", at(40), "capturing"],
    ]);
    expect(store.interruptUnfinished(at(60))).toBe(0);
  });
});

describe("SqliteJobStore with raw writes", () => {
  it.each([
    [
      "before viewports",
      `UPDATE jobs SET result = json_remove(json_extract(result, '$.captures[1]'), '$.viewport')`,
      ["https://fonts.example"],
    ],
    [
      "before blocked origins",
      `UPDATE jobs SET result = json_remove(json_extract(result, '$.captures[1]'), '$.viewport', '$.blockedOrigins')`,
      [],
    ],
  ])(
    "reads a result stored %s as one desktop capture",
    (_description, statement, origins) => {
      const { raw, reopen } = prepared();
      raw.exec(statement);

      expect(reopen().find(JobId.from(id(1)))?.result).toStrictEqual({
        captures: [
          {
            viewport: "desktop",
            url: "https://app.example/app/home",
            status: 200,
            blockedRequests: 1,
            blockedOrigins: origins,
            snapshotId: id(500),
            blueprintId: null,
          },
        ],
      });
    },
  );

  /** A database file with one partial job, and a raw connection to it. */
  function prepared() {
    const directory = mkdtempSync(join(tmpdir(), "velltric-jobs-"));
    directories.push(directory);
    const location = join(directory, "velltric.db");
    const database = setup(location);
    database.jobs.add(queued(1));
    database.jobs.save(partial(1));
    const raw = new Database(location);
    handles.push(raw);
    const reopen = () => open(location).jobs;
    return { raw, reopen };
  }

  it("reads a job stored with the basic profile as quick", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      `UPDATE jobs SET profile = 'basic', viewports = '["desktop"]', result = json_remove(json_extract(result, '$.captures[1]'), '$.viewport')`,
    );

    expect(reopen().find(JobId.from(id(1)))).toMatchObject({
      profile: "quick",
      viewports: ["desktop"],
      result: { captures: [{ viewport: "desktop", snapshotId: id(500) }] },
    });
  });

  it("reads a basic job that captured other viewports than desktop as custom", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      `UPDATE jobs SET profile = 'basic', viewports = '["mobile","desktop"]'`,
    );

    expect(reopen().find(JobId.from(id(1)))).toMatchObject({
      profile: "custom",
      viewports: ["mobile", "desktop"],
    });
  });

  it("reads a custom plan with sizes, and captures at some of its viewports", () => {
    const { raw, reopen } = prepared();
    raw.exec(
      `UPDATE jobs SET profile = 'custom', viewports = '["mobile","1440x900","1920x1080"]', result = json_set(result, '$.captures[1].viewport', '1920x1080')`,
    );

    expect(reopen().find(JobId.from(id(1)))).toMatchObject({
      profile: "custom",
      viewports: ["mobile", "1440x900", "1920x1080"],
      result: {
        captures: [{ viewport: "mobile" }, { viewport: "1920x1080" }],
      },
    });
  });

  it.each([
    ["an unknown state", "UPDATE jobs SET state = 'paused'"],
    ["a plan that is not JSON", "UPDATE jobs SET viewports = '[corrupted'"],
    ["an unknown stage", "UPDATE jobs SET stage = 'planning'"],
    ["another kind", "UPDATE jobs SET kind = 'crawl'"],
    ["a result that is not JSON", "UPDATE jobs SET result = '{corrupted'"],
    [
      "limitations that are not JSON",
      "UPDATE jobs SET limitations = '[corrupted'",
    ],
  ])("refuses in the database %s", (_description, statement) => {
    const { raw } = prepared();

    expect(() => raw.exec(statement)).toThrow();
  });

  it.each([
    ["an invalid job identifier", "UPDATE jobs SET id = 'corrupted-id'"],
    ["an unknown profile", "UPDATE jobs SET profile = 'corrupted'"],
    ["a quick job with another plan", "UPDATE jobs SET profile = 'quick'"],
    [
      "a basic job with a plan out of order",
      `UPDATE jobs SET profile = 'basic', viewports = '["desktop","mobile"]'`,
    ],
    [
      "a deep job with its plan and one more viewport",
      `UPDATE jobs SET viewports = '["mobile","tablet","desktop","1440x900"]'`,
    ],
    [
      "a deep job with another plan",
      `UPDATE jobs SET viewports = '["mobile","desktop"]'`,
    ],
    ["a plan that is not a list", `UPDATE jobs SET viewports = '"corrupted"'`],
    [
      "a plan with something else than a viewport",
      `UPDATE jobs SET profile = 'custom', viewports = '["mobile",7,"desktop"]'`,
    ],
    [
      "a plan with an unknown viewport",
      `UPDATE jobs SET profile = 'custom', viewports = '["mobile","corrupted","desktop"]'`,
    ],
    [
      "an empty plan",
      `UPDATE jobs SET profile = 'custom', viewports = '[]', result = NULL, state = 'cancelled', limitations = '[]'`,
    ],
    [
      "a plan out of order",
      `UPDATE jobs SET profile = 'custom', viewports = '["desktop","mobile"]'`,
    ],
    [
      "a plan with a size that has a name",
      `UPDATE jobs SET profile = 'custom', viewports = '["390x844","desktop"]'`,
    ],
    [
      "a plan with a repeated viewport",
      `UPDATE jobs SET profile = 'custom', viewports = '["mobile","mobile","desktop"]'`,
    ],
    ["a blank section", "UPDATE jobs SET section = ' '"],
    [
      "a section over 300 characters",
      "UPDATE jobs SET section = printf('%.*c', 301, 'a')",
    ],
    [
      "a section with a control character",
      "UPDATE jobs SET section = 'main' || char(10)",
    ],
    [
      "a plan with more than three viewports",
      `UPDATE jobs SET profile = 'custom', viewports = '["mobile","tablet","1024x700","desktop"]'`,
    ],
    [
      "a completed job without every viewport of its plan",
      "UPDATE jobs SET state = 'completed', limitations = '[]'",
    ],
    [
      "a capture outside the plan",
      `UPDATE jobs SET profile = 'custom', viewports = '["mobile","tablet"]'`,
    ],
    ["a time that is not ISO 8601", "UPDATE jobs SET created_at = 'yesterday'"],
    [
      "an impossible date",
      "UPDATE jobs SET finished_at = '2026-02-30T00:00:00.000Z'",
    ],
    [
      "an unknown error code",
      "UPDATE jobs SET state = 'failed', error = 'corrupted', result = NULL, limitations = '[]'",
    ],
    [
      "a failure without an error",
      "UPDATE jobs SET state = 'failed', result = NULL, limitations = '[]'",
    ],
    [
      "a finished job without a finish time",
      "UPDATE jobs SET finished_at = NULL",
    ],
    ["a running job with a finish time", "UPDATE jobs SET state = 'running'"],
    ["a partial job without a result", "UPDATE jobs SET result = NULL"],
    ["a partial job without limitations", "UPDATE jobs SET limitations = '[]'"],
    [
      "a limitation that makes nothing partial",
      `UPDATE jobs SET limitations = '["frames_not_captured"]'`,
    ],
    [
      "a repeated limitation",
      `UPDATE jobs SET limitations = '["dom_too_large","dom_too_large"]'`,
    ],
    [
      "a result with an extra field",
      `UPDATE jobs SET result = json_set(result, '$.captures[0].corrupted', 1)`,
    ],
    [
      "a result with an invalid snapshot",
      `UPDATE jobs SET result = json_set(result, '$.captures[1].snapshotId', 'corrupted')`,
    ],
    [
      "a result with an impossible status",
      `UPDATE jobs SET result = json_set(result, '$.captures[1].status', 42)`,
    ],
    ["a started job without a start time", "UPDATE jobs SET started_at = NULL"],
    [
      "a finished job with no stage after starting",
      "UPDATE jobs SET stage = NULL",
    ],
    [
      "a queued job with a stage",
      "UPDATE jobs SET state = 'queued', started_at = NULL, finished_at = NULL, result = NULL, limitations = '[]'",
    ],
    [
      "a finish before the start",
      "UPDATE jobs SET finished_at = '2026-11-30T12:00:00.000Z'",
    ],
    [
      "a start before the creation",
      "UPDATE jobs SET started_at = '2026-01-01T00:00:00.000Z'",
    ],
    [
      "a target with a query string",
      "UPDATE jobs SET target_url = 'https://app.example/app?corrupted=1'",
    ],
    [
      "a target with credentials",
      "UPDATE jobs SET target_url = 'https://corrupted:pw@app.example/app'",
    ],
    [
      "a result URL with a fragment",
      `UPDATE jobs SET result = json_set(result, '$.captures[1].url', 'https://app.example/#corrupted')`,
    ],
    [
      "a queued job with a start time",
      "UPDATE jobs SET state = 'queued', finished_at = NULL, result = NULL, limitations = '[]'",
    ],
    [
      "no captures",
      `UPDATE jobs SET result = json_set(result, '$.captures', json('[]'))`,
    ],
    [
      "captures out of order",
      `UPDATE jobs SET result = json_set(result, '$.captures[0].viewport', 'desktop', '$.captures[1].viewport', 'mobile')`,
    ],
    [
      "a repeated viewport",
      `UPDATE jobs SET result = json_set(result, '$.captures[0].viewport', 'desktop')`,
    ],
    [
      "an unknown viewport",
      `UPDATE jobs SET result = json_set(result, '$.captures[0].viewport', 'corrupted')`,
    ],
    [
      "a listed capture without a viewport",
      // The last one: without a viewport, it would read as desktop and keep
      // the order.
      `UPDATE jobs SET result = json_remove(result, '$.captures[1].viewport')`,
    ],
    [
      "a listed capture with another field for its viewport",
      `UPDATE jobs SET result = json_set(json_remove(result, '$.captures[1].viewport'), '$.captures[1].corrupted', 1)`,
    ],
    [
      "a listed capture with another field for its blocked origins",
      `UPDATE jobs SET result = json_set(json_remove(result, '$.captures[1].blockedOrigins'), '$.captures[1].corrupted', 1)`,
    ],
    [
      "a listed capture without blocked origins",
      `UPDATE jobs SET result = json_remove(result, '$.captures[0].blockedOrigins')`,
    ],
    [
      "a single capture's fields with a viewport",
      `UPDATE jobs SET result = json_extract(result, '$.captures[1]')`,
    ],
    [
      "a result with captures and other fields",
      `UPDATE jobs SET result = json_set(result, '$.corrupted', 1)`,
    ],
    [
      "an unknown limitation",
      `UPDATE jobs SET limitations = '["viewport_failed","corrupted"]'`,
    ],
    [
      "a blocked origin with a path",
      `UPDATE jobs SET result = json_set(result, '$.captures[1].blockedOrigins', json('["https://a.example/corrupted"]'))`,
    ],
    [
      "blocked origins that are not a list",
      `UPDATE jobs SET result = json_set(result, '$.captures[1].blockedOrigins', 'corrupted')`,
    ],
    [
      "more blocked origins than the limit",
      `UPDATE jobs SET result = json_set(result, '$.captures[1].blockedOrigins', json('["https://a0.example","https://a1.example","https://a2.example","https://a3.example","https://a4.example","https://a5.example","https://a6.example","https://a7.example","https://a8.example","https://a9.example","https://corrupted.example"]'))`,
    ],
  ])("reports a job with %s, without echoing it", (_description, statement) => {
    const { raw, reopen } = prepared();
    raw.exec(statement);
    const store = reopen();

    // A row whose identifier changed is reached only by listing.
    const reads = [() => store.list(ProjectId.from(projectA), 10)];
    if (!statement.includes("SET id")) {
      reads.push(() =>
        [store.find(JobId.from(id(1)))].flatMap((job) => job ?? []),
      );
    }
    for (const read of reads) {
      let error: unknown;
      try {
        read();
      } catch (failure) {
        error = failure;
      }
      expect(error).toBeInstanceOf(StoredJobIntegrityError);
      expect(String(error)).not.toContain("corrupted");
    }
  });
});
