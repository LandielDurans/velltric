import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  EvidenceId,
  JobId,
  Project,
  ProjectId,
  ProjectName,
  Reference,
  ReferenceId,
  ReferenceUrl,
  ScopeGrant,
  ScopeGrantId,
  ScopeOrigin,
  ScopePathPrefix,
  SessionId,
  SnapshotId,
  WorkspaceValidationError,
} from "@velltric/core";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { WhatwgUrlParser } from "./whatwg-url-parser.js";

import {
  IncompatibleProjectDatabaseError,
  StoredProjectIntegrityError,
  StoredReferenceIntegrityError,
  StoredScopeGrantIntegrityError,
} from "./project-database-errors.js";
import { describeProjectStoreContract } from "./project-store-contract.test-support.js";
import { describeReferenceStoreContract } from "./reference-store-contract.test-support.js";
import { describeScopeGrantStoreContract } from "./scope-grant-store-contract.test-support.js";
import type { SqliteProjectStore } from "./sqlite-project-store.js";
import { SqliteWorkspaceDatabase } from "./sqlite-workspace-database.js";

const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";

const version1Schema = [
  "CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL) STRICT",
];

const version2Schema = [
  ...version1Schema,
  `CREATE TABLE project_references (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    role TEXT NOT NULL CHECK (role IN ('primary', 'complementary')),
    url TEXT NOT NULL
  ) STRICT`,
  "CREATE UNIQUE INDEX project_references_one_primary ON project_references (project_id) WHERE role = 'primary'",
  "CREATE INDEX project_references_by_project ON project_references (project_id)",
];

const version3Schema = [
  ...version2Schema,
  `CREATE TABLE scope_grants (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    origin TEXT NOT NULL,
    path_prefix TEXT NOT NULL,
    allow_private_network INTEGER NOT NULL
      CHECK (allow_private_network IN (0, 1)),
    UNIQUE (project_id, origin, path_prefix)
  ) STRICT`,
];

const version4Schema = [
  ...version3Schema,
  `CREATE TABLE snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    url TEXT NOT NULL,
    viewport_width INTEGER NOT NULL CHECK (viewport_width > 0),
    viewport_height INTEGER NOT NULL CHECK (viewport_height > 0),
    captured_at TEXT NOT NULL,
    complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
    limitations TEXT NOT NULL CHECK (json_valid(limitations)),
    UNIQUE (id, project_id)
  ) STRICT`,
  "CREATE INDEX snapshots_by_project ON snapshots (project_id, captured_at)",
  `CREATE TABLE evidence (
    id TEXT PRIMARY KEY NOT NULL,
    snapshot_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('screenshot', 'dom', 'css')),
    media_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    UNIQUE (snapshot_id, kind),
    FOREIGN KEY (snapshot_id, project_id) REFERENCES snapshots (id, project_id)
  ) STRICT`,
];

const version5Schema = [
  ...version4Schema,
  `CREATE TABLE blueprints (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL UNIQUE,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    kind TEXT NOT NULL,
    derived_at TEXT NOT NULL,
    content TEXT NOT NULL
      CHECK (json_valid(content) AND length(CAST(content AS BLOB)) <= 262144),
    FOREIGN KEY (snapshot_id, project_id) REFERENCES snapshots (id, project_id)
  ) STRICT`,
  "CREATE INDEX blueprints_by_project ON blueprints (project_id)",
];

const version6Schema = [
  ...version5Schema,
  `CREATE TABLE jobs (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects (id),
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('scan')),
    profile TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'cancelling',
      'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
    stage TEXT CHECK (stage IN ('navigating', 'capturing')),
    target_url TEXT NOT NULL,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    result TEXT CHECK (json_valid(result)),
    error TEXT,
    limitations TEXT NOT NULL CHECK (json_valid(limitations))
  ) STRICT`,
  "CREATE INDEX jobs_by_project ON jobs (project_id, created_at)",
];

const version7Schema = [
  ...version6Schema,
  `ALTER TABLE jobs ADD COLUMN viewports TEXT NOT NULL DEFAULT '["desktop"]'
    CHECK (json_valid(viewports))`,
];

/** Handles opened by a test; every one is closed after the test. */
const openHandles: { close(): unknown }[] = [];
let directory: string | undefined;

function track<T extends { close(): unknown }>(handle: T): T {
  openHandles.push(handle);
  return handle;
}

function databasePath(): string {
  directory ??= mkdtempSync(join(tmpdir(), "velltric-infrastructure-"));
  return join(directory, "projects.db");
}

function openDatabase(location: string): SqliteWorkspaceDatabase {
  return track(SqliteWorkspaceDatabase.open(location));
}

function openRaw(location: string): Database.Database {
  return track(new Database(location));
}

function fileDigest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }

  throw new Error("Expected the action to throw.");
}

beforeEach(() => {
  directory = undefined;
});

afterEach(() => {
  const failures: unknown[] = [];

  for (const handle of openHandles.splice(0)) {
    try {
      handle.close();
    } catch (error) {
      failures.push(error);
    }
  }

  if (directory !== undefined) {
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
  }

  if (failures.length > 0) {
    throw new AggregateError(failures, "A test handle could not be closed.");
  }
});

describeProjectStoreContract(
  "SQLite in memory",
  () => openDatabase(":memory:").projects,
);

describeProjectStoreContract("SQLite file", () => {
  const location = databasePath();
  rmSync(location, { force: true });
  return openDatabase(location).projects;
});

describeReferenceStoreContract("SQLite in memory", () => {
  const database = openDatabase(":memory:");
  return { projects: database.projects, references: database.references };
});

describeReferenceStoreContract("SQLite file", () => {
  const location = databasePath();
  rmSync(location, { force: true });
  const database = openDatabase(location);
  return { projects: database.projects, references: database.references };
});

describeScopeGrantStoreContract("SQLite in memory", () => {
  const database = openDatabase(":memory:");
  return { projects: database.projects, scopeGrants: database.scopeGrants };
});

describeScopeGrantStoreContract("SQLite file", () => {
  const location = databasePath();
  rmSync(location, { force: true });
  const database = openDatabase(location);
  return { projects: database.projects, scopeGrants: database.scopeGrants };
});

/** Writes a database file with the given statements and schema version. */
function writeRaw(
  location: string,
  statements: readonly string[],
  version: number,
  pragma = "",
): void {
  const raw = new Database(location);
  for (const statement of statements) {
    raw.exec(statement);
  }
  if (pragma !== "") {
    raw.pragma(pragma);
  }
  raw.pragma(`user_version = ${String(version)}`);
  raw.close();
}

describe("SqliteWorkspaceDatabase", () => {
  it("keeps projects after the database is closed and opened again", () => {
    const location = databasePath();
    const first = openDatabase(location);
    first.projects.add(
      Project.create({
        id: ProjectId.from(firstId),
        name: ProjectName.from("Checkout redesign"),
      }),
    );
    first.close();

    const reopened = openDatabase(location);

    expect(
      reopened.projects.findById(ProjectId.from(firstId))?.name.value,
    ).toBe("Checkout redesign");
  });

  it("creates the whole schema at version 8 in an empty database", () => {
    const location = databasePath();
    openDatabase(location).close();

    const raw = openRaw(location);

    expect(raw.pragma("user_version", { simple: true })).toBe(8);
    expect(
      raw
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
        )
        .pluck()
        .all(),
    ).toStrictEqual([
      "blueprints",
      "evidence",
      "jobs",
      "project_references",
      "projects",
      "scope_grants",
      "snapshots",
    ]);
  });

  it("upgrades a version 1 database to version 8 and keeps its projects", () => {
    const location = databasePath();
    const raw = new Database(location);
    raw.exec(
      "CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL) STRICT",
    );
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    raw.pragma("user_version = 1");
    raw.close();

    const database = openDatabase(location);

    expect(
      database.projects.findById(ProjectId.from(firstId))?.name.value,
    ).toBe("Kept");
    expect(
      database.references.listReferences(ProjectId.from(firstId)),
    ).toStrictEqual([]);
    expect(
      database.scopeGrants.listGrants(ProjectId.from(firstId)),
    ).toStrictEqual([]);
    database.close();
    const check = openRaw(location);
    expect(check.pragma("user_version", { simple: true })).toBe(8);
  });

  it("upgrades a version 2 database to version 8 and keeps its projects and references", () => {
    const location = databasePath();
    writeRaw(location, version2Schema, 2);
    const raw = new Database(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    raw
      .prepare(
        "INSERT INTO project_references (id, project_id, role, url) VALUES (?, ?, ?, ?)",
      )
      .run(secondId, firstId, "primary", "https://a.example/");
    raw.close();

    const database = openDatabase(location);

    expect(
      database.references
        .listReferences(ProjectId.from(firstId))
        .map((reference) => reference.url.value),
    ).toStrictEqual(["https://a.example/"]);
    expect(
      database.scopeGrants.listGrants(ProjectId.from(firstId)),
    ).toStrictEqual([]);
    database.close();
    expect(openRaw(location).pragma("user_version", { simple: true })).toBe(8);
  });

  it("upgrades a version 3 database to version 8 and keeps its scope grants", () => {
    const location = databasePath();
    writeRaw(location, version3Schema, 3);
    const raw = new Database(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    raw
      .prepare(
        "INSERT INTO scope_grants (id, project_id, origin, path_prefix, allow_private_network) VALUES (?, ?, ?, ?, ?)",
      )
      .run(secondId, firstId, "https://a.example", "/", 0);
    raw.close();

    const database = openDatabase(location);

    expect(
      database.scopeGrants
        .listGrants(ProjectId.from(firstId))
        .map((grant) => grant.origin.value),
    ).toStrictEqual(["https://a.example"]);
    expect(
      database.snapshots.listSnapshots(ProjectId.from(firstId), 10),
    ).toStrictEqual([]);
    database.close();
    expect(openRaw(location).pragma("user_version", { simple: true })).toBe(8);
  });

  it.each([
    [
      "the version 3 schema and another object",
      [...version3Schema, "CREATE TABLE notes (body TEXT)"],
    ],
    ["the version 3 schema without its grants table", version2Schema],
    [
      "a grants table with other columns",
      [
        ...version2Schema,
        "CREATE TABLE scope_grants (id TEXT PRIMARY KEY, origin TEXT)",
      ],
    ],
  ])(
    "refuses a version 3 database with %s and leaves it unmodified",
    (_description, statements) => {
      const location = databasePath();
      writeRaw(location, statements, 3);
      const before = fileDigest(location);

      const error = thrownBy(() => openDatabase(location));

      expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
      expect(error).toHaveProperty("reason", "not_a_project_database");
      expect(fileDigest(location)).toBe(before);
    },
  );

  it("creates the same schema by upgrading as in an empty database", () => {
    const schemaOf = (location: string) =>
      openRaw(location)
        .prepare("SELECT type, name, tbl_name FROM sqlite_schema ORDER BY name")
        .all();
    const fresh = databasePath();
    openDatabase(fresh).close();
    const upgraded = `${fresh}-upgraded`;
    writeRaw(upgraded, version1Schema, 1);
    openDatabase(upgraded).close();

    expect(schemaOf(upgraded)).toStrictEqual(schemaOf(fresh));
  });

  it.each([
    ["only the version 1 table", version1Schema, ""],
    [
      "the version 2 schema and another object",
      [...version2Schema, "CREATE TABLE notes (body TEXT)"],
      "",
    ],
    [
      "the version 2 schema without one of its indexes",
      version2Schema.slice(0, 3),
      "",
    ],
    [
      "a references table with other columns",
      [
        ...version1Schema,
        "CREATE TABLE project_references (id TEXT PRIMARY KEY, url TEXT)",
      ],
      "",
    ],
    [
      "the version 2 schema and an application identifier",
      version2Schema,
      "application_id = 1234",
    ],
  ])(
    "refuses a version 2 database with %s and leaves it unmodified",
    (_description, statements, pragma) => {
      const location = databasePath();
      writeRaw(location, statements, 2, pragma);
      const before = fileDigest(location);

      const error = thrownBy(() => openDatabase(location));

      expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
      expect(error).toHaveProperty("reason", "not_a_project_database");
      expect(fileDigest(location)).toBe(before);
    },
  );

  it.each([
    ["only an unrelated table", ["CREATE TABLE notes (body TEXT)"], ""],
    [
      "a projects table with other columns",
      ["CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT)"],
      "",
    ],
    [
      "the version 1 table and another object",
      [
        "CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL) STRICT",
        "CREATE TABLE notes (body TEXT)",
      ],
      "",
    ],
    ["the version 2 schema", version2Schema, ""],
    [
      "the version 1 table and an application identifier",
      [
        "CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL) STRICT",
      ],
      "application_id = 1234",
    ],
  ])(
    "refuses a version 1 database with %s and leaves it unmodified",
    (_description, statements, pragma) => {
      const location = databasePath();
      const raw = new Database(location);
      for (const statement of statements) {
        raw.exec(statement);
      }
      if (pragma !== "") {
        raw.pragma(pragma);
      }
      raw.pragma("user_version = 1");
      raw.close();
      const before = fileDigest(location);

      const error = thrownBy(() => openDatabase(location));

      expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
      expect(error).toHaveProperty("reason", "not_a_project_database");
      expect(fileDigest(location)).toBe(before);
    },
  );

  it("upgrades a version 4 database to version 8 and keeps its snapshots and evidence", () => {
    const location = databasePath();
    writeRaw(location, version4Schema, 4);
    const raw = new Database(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    raw
      .prepare(
        "INSERT INTO snapshots (id, project_id, url, viewport_width, viewport_height, captured_at, complete, limitations) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        secondId,
        firstId,
        "https://a.example/",
        1280,
        800,
        "2026-11-30T10:00:00.000Z",
        1,
        "[]",
      );
    raw.close();

    const database = openDatabase(location);

    expect(
      database.snapshots
        .listSnapshots(ProjectId.from(firstId), 10)
        .map((snapshot) => snapshot.url),
    ).toStrictEqual(["https://a.example/"]);
    expect(
      database.snapshots.findLatestBlueprint(ProjectId.from(firstId)),
    ).toBeUndefined();
    database.close();
    expect(openRaw(location).pragma("user_version", { simple: true })).toBe(8);
  });

  it("refuses a version 4 database that lacks its evidence table", () => {
    const location = databasePath();
    writeRaw(location, version4Schema.slice(0, -1), 4);
    const before = fileDigest(location);

    const error = thrownBy(() => openDatabase(location));

    expect(error).toHaveProperty("reason", "not_a_project_database");
    expect(fileDigest(location)).toBe(before);
  });

  it("upgrades a version 5 database to version 8 and keeps its projects", () => {
    const location = databasePath();
    writeRaw(location, version5Schema, 5);
    const raw = new Database(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    raw.close();

    const database = openDatabase(location);

    expect(
      database.projects.findById(ProjectId.from(firstId))?.name.value,
    ).toBe("Kept");
    expect(database.jobs.list(ProjectId.from(firstId), 10)).toStrictEqual([]);
    database.close();
    expect(openRaw(location).pragma("user_version", { simple: true })).toBe(8);
  });

  it("upgrades a version 6 database to version 8, its jobs planned from what they captured", () => {
    const location = databasePath();
    writeRaw(location, version6Schema, 6);
    const raw = new Database(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    const snapshotId = "01890000-0000-7000-a000-000000000500";
    raw
      .prepare(
        "INSERT INTO jobs (id, project_id, session_id, kind, profile, state, stage, target_url, created_at, started_at, finished_at, result, error, limitations) VALUES (?, ?, ?, 'scan', 'basic', 'completed', 'capturing', ?, ?, ?, ?, ?, NULL, '[]')",
      )
      .run(
        "01890000-0000-7000-a000-000000000001",
        firstId,
        "01890000-0000-7000-9000-000000000001",
        "https://a.example/",
        "2026-11-30T10:00:00.000Z",
        "2026-11-30T10:00:01.000Z",
        "2026-11-30T10:00:02.000Z",
        JSON.stringify({
          url: "https://a.example/",
          status: 200,
          blockedRequests: 0,
          snapshotId,
          blueprintId: null,
        }),
      );
    // A basic scan of VLT-ANL-001 at two viewports.
    const capture = (viewport: string) => ({
      viewport,
      url: "https://a.example/",
      status: 200,
      blockedRequests: 0,
      blockedOrigins: [],
      snapshotId,
      blueprintId: null,
    });
    raw
      .prepare(
        "INSERT INTO jobs (id, project_id, session_id, kind, profile, state, stage, target_url, created_at, started_at, finished_at, result, error, limitations) VALUES (?, ?, ?, 'scan', 'basic', 'partial', 'capturing', ?, ?, ?, ?, ?, NULL, '[\"viewport_failed\"]')",
      )
      .run(
        "01890000-0000-7000-a000-000000000002",
        firstId,
        "01890000-0000-7000-9000-000000000001",
        "https://a.example/",
        "2026-11-30T11:00:00.000Z",
        "2026-11-30T11:00:01.000Z",
        "2026-11-30T11:00:02.000Z",
        JSON.stringify({ captures: [capture("mobile"), capture("desktop")] }),
      );
    raw.close();

    const database = openDatabase(location);

    expect(database.jobs.list(ProjectId.from(firstId), 10)).toMatchObject([
      {
        profile: "custom",
        viewports: ["mobile", "desktop"],
        state: "partial",
        result: {
          captures: [{ viewport: "mobile" }, { viewport: "desktop" }],
        },
      },
      {
        profile: "quick",
        viewports: ["desktop"],
        state: "completed",
        result: { captures: [{ viewport: "desktop", snapshotId }] },
      },
    ]);
    database.close();
    expect(openRaw(location).pragma("user_version", { simple: true })).toBe(8);
  });

  it("upgrades a version 7 database to version 8, its snapshots and jobs of the whole page", () => {
    const location = databasePath();
    writeRaw(location, version7Schema, 7);
    const raw = new Database(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "Kept");
    const snapshotId = "01890000-0000-7000-a000-000000000500";
    raw
      .prepare(
        "INSERT INTO snapshots (id, project_id, url, viewport_width, viewport_height, captured_at, complete, limitations) VALUES (?, ?, 'https://a.example/', 1280, 800, '2026-11-30T10:00:00.000Z', 1, '[]')",
      )
      .run(snapshotId, firstId);
    raw
      .prepare(
        "INSERT INTO jobs (id, project_id, session_id, kind, profile, viewports, state, stage, target_url, created_at, started_at, finished_at, result, error, limitations) VALUES (?, ?, ?, 'scan', 'quick', '[\"desktop\"]', 'queued', NULL, 'https://a.example/', '2026-11-30T10:00:00.000Z', NULL, NULL, NULL, NULL, '[]')",
      )
      .run(
        "01890000-0000-7000-a000-000000000001",
        firstId,
        "01890000-0000-7000-9000-000000000001",
      );
    raw.close();

    const database = openDatabase(location);

    expect(
      database.snapshots.findSnapshot(SnapshotId.from(snapshotId))?.section,
    ).toBeNull();
    expect(
      database.jobs.list(ProjectId.from(firstId), 10).map((job) => job.section),
    ).toStrictEqual([null]);
    database.close();
    expect(openRaw(location).pragma("user_version", { simple: true })).toBe(8);
  });

  it("refuses a version 7 database that lacks its viewports column", () => {
    const location = databasePath();
    writeRaw(location, version6Schema, 7);
    const before = fileDigest(location);

    const error = thrownBy(() => openDatabase(location));

    expect(error).toHaveProperty("reason", "not_a_project_database");
    expect(fileDigest(location)).toBe(before);
  });

  it("refuses a version 6 database that lacks its jobs index", () => {
    const location = databasePath();
    writeRaw(location, version6Schema.slice(0, -1), 6);
    const before = fileDigest(location);

    const error = thrownBy(() => openDatabase(location));

    expect(error).toHaveProperty("reason", "not_a_project_database");
    expect(fileDigest(location)).toBe(before);
  });

  it("refuses a version 5 database that lacks its blueprints index", () => {
    const location = databasePath();
    writeRaw(location, version5Schema.slice(0, -1), 5);
    const before = fileDigest(location);

    const error = thrownBy(() => openDatabase(location));

    expect(error).toHaveProperty("reason", "not_a_project_database");
    expect(fileDigest(location)).toBe(before);
  });

  it("opens a version 8 database without modifying it", () => {
    const location = databasePath();
    openDatabase(location).close();
    const before = fileDigest(location);

    openDatabase(location).close();

    expect(fileDigest(location)).toBe(before);
  });

  it("refuses a newer schema version and leaves the database unmodified", () => {
    const location = databasePath();
    const raw = openRaw(location);
    raw.exec("CREATE TABLE projects (id TEXT, name TEXT, extra TEXT)");
    raw.pragma("user_version = 9");
    raw.close();
    const before = fileDigest(location);

    const error = thrownBy(() => openDatabase(location));

    expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
    expect(error).toHaveProperty("reason", "newer_schema_version");
    expect(fileDigest(location)).toBe(before);
  });

  it("refuses a foreign database with schema version 0 and leaves it unmodified", () => {
    const location = databasePath();
    const raw = openRaw(location);
    raw.exec("CREATE TABLE notes (body TEXT)");
    raw.prepare("INSERT INTO notes (body) VALUES (?)").run("unrelated data");
    raw.close();
    const before = fileDigest(location);

    const error = thrownBy(() => openDatabase(location));

    expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
    expect(error).toHaveProperty("reason", "not_a_project_database");
    expect(fileDigest(location)).toBe(before);
  });

  it.each([
    ["a negative schema version", "user_version = -3"],
    ["an application identifier", "application_id = 1234"],
  ])(
    "refuses an empty database with %s and leaves it unmodified",
    (_description, pragma) => {
      const location = databasePath();
      const raw = openRaw(location);
      raw.pragma(pragma);
      raw.close();
      const before = fileDigest(location);

      const error = thrownBy(() =>
        track(SqliteWorkspaceDatabase.open(location)),
      );

      expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
      expect(error).toHaveProperty("reason", "not_a_project_database");
      expect(fileDigest(location)).toBe(before);
    },
  );

  it.each(["", "  "])("rejects the blank location %j", (location) => {
    expect(() => track(SqliteWorkspaceDatabase.open(location))).toThrow(
      TypeError,
    );
  });

  it("stores the display name in a STRICT text column", () => {
    const location = databasePath();
    openDatabase(location).close();
    const raw = openRaw(location);

    expect(() =>
      raw
        .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
        .run(firstId, Buffer.from("binary name")),
    ).toThrow();
  });

  it.runIf(process.platform === "linux")(
    "closes the connection of a refused database on Linux",
    () => {
      const location = databasePath();
      const raw = openRaw(location);
      raw.pragma("user_version = 5");
      raw.close();

      thrownBy(() => track(SqliteWorkspaceDatabase.open(location)));

      const openFiles = readdirSync("/proc/self/fd").map((descriptor) => {
        try {
          return readlinkSync(join("/proc/self/fd", descriptor));
        } catch {
          return "";
        }
      });
      expect(openFiles).not.toContain(location);
    },
  );

  it("does not leave the database file open after refusing it", () => {
    const location = databasePath();
    const raw = openRaw(location);
    raw.pragma("user_version = 5");
    raw.close();

    thrownBy(() => track(SqliteWorkspaceDatabase.open(location)));

    // On Windows, removing a file that is still open fails.
    rmSync(location);
    expect(() => readFileSync(location)).toThrow();
  });

  it("relies on SQLite rolling back the schema and its version together", () => {
    const raw = openRaw(databasePath());

    expect(() => {
      raw
        .transaction(() => {
          raw.exec("CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL)");
          raw.pragma("user_version = 1");
          throw new Error("Simulated failure during bootstrap.");
        })
        .immediate();
    }).toThrow("Simulated failure during bootstrap.");

    expect(raw.pragma("user_version", { simple: true })).toBe(0);
    expect(
      raw.prepare("SELECT count(*) FROM sqlite_schema").pluck().get(),
    ).toBe(0);
  });

  describe("with a corrupted row", () => {
    const corruptedName = "corrupted-name-value";
    const corruptedId = "corrupted-identifier-value";

    function storeWithRows(
      rows: readonly [string, string][],
    ): SqliteProjectStore {
      const location = databasePath();
      openDatabase(location).close();
      const raw = openRaw(location);
      const insert = raw.prepare(
        "INSERT INTO projects (id, name) VALUES (?, ?)",
      );
      for (const [id, name] of rows) {
        insert.run(id, name);
      }
      raw.close();
      return openDatabase(location).projects;
    }

    it("reports an invalid identifier when listing instead of skipping it", () => {
      const store = storeWithRows([
        [firstId, "Checkout redesign"],
        [corruptedId, corruptedName],
      ]);

      const error = thrownBy(() => store.list());

      expect(error).toBeInstanceOf(StoredProjectIntegrityError);
      expect(error).not.toBeInstanceOf(WorkspaceValidationError);
      expect(error).toHaveProperty("cause.code", "invalid_project_id");
    });

    it("reports an invalid name when finding the project", () => {
      const store = storeWithRows([[secondId, "   "]]);

      const error = thrownBy(() => store.findById(ProjectId.from(secondId)));

      expect(error).toBeInstanceOf(StoredProjectIntegrityError);
      expect(error).toHaveProperty("cause.code", "invalid_project_name");
    });

    it("never puts the stored values in the error message", () => {
      const store = storeWithRows([[corruptedId, corruptedName]]);

      const error = thrownBy(() => store.list());

      expect(error).toBeInstanceOf(StoredProjectIntegrityError);
      expect(error).toHaveProperty(
        "message",
        "A stored project is not a valid domain value.",
      );
    });
  });

  it("cannot be used after it is closed", () => {
    const database = openDatabase(":memory:");

    database.close();

    expect(() => database.projects.list()).toThrow();
    expect(() =>
      database.references.listReferences(ProjectId.from(firstId)),
    ).toThrow();
  });

  describe("with a corrupted reference row", () => {
    function referencesWithRow(row: [string, string, string, string]) {
      const location = databasePath();
      openDatabase(location).close();
      const raw = new Database(location);
      raw
        .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
        .run(firstId, "P");
      raw
        .prepare(
          "INSERT INTO project_references (id, project_id, role, url) VALUES (?, ?, ?, ?)",
        )
        .run(...row);
      raw.close();
      return openDatabase(location).references;
    }

    it.each([
      [
        "an invalid identifier",
        ["corrupted-reference-id", firstId, "primary", "https://a.example/"],
      ],
      [
        "a URL that is not normalized",
        [secondId, firstId, "primary", "https://A.example/"],
      ],
      [
        "a URL with a query string",
        [
          secondId,
          firstId,
          "primary",
          "https://a.example/?secret=corrupted-value",
        ],
      ],
      [
        "a value that is not a URL",
        [secondId, firstId, "primary", "corrupted-url-value"],
      ],
    ] as const)(
      "reports %s instead of skipping it, without echoing it",
      (_description, row) => {
        const references = referencesWithRow([...row]);

        const error = thrownBy(() =>
          references.listReferences(ProjectId.from(firstId)),
        );

        expect(error).toBeInstanceOf(StoredReferenceIntegrityError);
        expect(error).not.toBeInstanceOf(WorkspaceValidationError);
        expect(error).toHaveProperty(
          "message",
          "A stored reference is not a valid domain value.",
        );
        expect(String(error)).not.toContain("corrupted");
      },
    );
  });

  describe("with a corrupted scope grant row", () => {
    function grantsWithRow(row: [string, string, string, string, number]) {
      const location = databasePath();
      openDatabase(location).close();
      // Tracked, so it is closed even when the insertion throws; Windows
      // cannot remove a file that is still open.
      const raw = openRaw(location);
      raw
        .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
        .run(firstId, "P");
      raw
        .prepare(
          "INSERT INTO scope_grants (id, project_id, origin, path_prefix, allow_private_network) VALUES (?, ?, ?, ?, ?)",
        )
        .run(...row);
      raw.close();
      return openDatabase(location).scopeGrants;
    }

    it.each([
      [
        "an invalid identifier",
        ["corrupted-grant-id", firstId, "https://a.example", "/", 0],
      ],
      [
        "an origin that is not normalized",
        [secondId, firstId, "https://A.example:443", "/", 0],
      ],
      [
        "an origin with a path",
        [secondId, firstId, "https://a.example/corrupted", "/", 0],
      ],
      [
        "an origin with credentials",
        [secondId, firstId, "https://corrupted:pw@a.example", "/", 0],
      ],
      [
        "a value that is not an origin",
        [secondId, firstId, "corrupted-origin-value", "/", 0],
      ],
      [
        "a path prefix that is not normalized",
        [secondId, firstId, "https://a.example", "/corrupted/", 0],
      ],
      [
        "an invalid path prefix",
        [secondId, firstId, "https://a.example", "/corrupted/../x", 0],
      ],
    ] as const)(
      "reports %s instead of skipping it, without echoing it",
      (_description, row) => {
        const grants = grantsWithRow([...row]);

        const error = thrownBy(() =>
          grants.listGrants(ProjectId.from(firstId)),
        );

        expect(error).toBeInstanceOf(StoredScopeGrantIntegrityError);
        expect(error).not.toBeInstanceOf(WorkspaceValidationError);
        expect(error).toHaveProperty(
          "message",
          "A stored scope grant is not a valid domain value.",
        );
        expect(String(error)).not.toContain("corrupted");
      },
    );

    it("refuses a private-network flag other than 0 or 1 at the database level", () => {
      expect(() =>
        grantsWithRow([secondId, firstId, "https://a.example", "/", 2]),
      ).toThrow();
    });
  });

  it("refuses a role other than primary or complementary at the database level", () => {
    const location = databasePath();
    openDatabase(location).close();
    const raw = openRaw(location);
    raw
      .prepare("INSERT INTO projects (id, name) VALUES (?, ?)")
      .run(firstId, "P");

    expect(() =>
      raw
        .prepare(
          "INSERT INTO project_references (id, project_id, role, url) VALUES (?, ?, ?, ?)",
        )
        .run(secondId, firstId, "secondary", "https://a.example/"),
    ).toThrow();
  });
});

describe("SqliteWorkspaceDatabase.eraseProject", () => {
  /** A project with a reference, a grant, a snapshot with evidence and a job. */
  function fill(database: SqliteWorkspaceDatabase, project: string, n: number) {
    const projectId = ProjectId.from(project);
    const parser = new WhatwgUrlParser();
    const id = (prefix: string) =>
      `01890000-0000-7000-${prefix}-00000000000${String(n)}`;
    database.projects.add(
      Project.create({ id: projectId, name: ProjectName.from("P") }),
    );
    database.references.addReference(
      Reference.create({
        id: ReferenceId.from(id("b000")),
        projectId,
        role: "primary",
        url: ReferenceUrl.from(
          "https://a.example/",
          parser.parse("https://a.example/"),
        ),
      }),
    );
    database.scopeGrants.addGrant(
      ScopeGrant.create({
        id: ScopeGrantId.from(id("8000")),
        projectId,
        origin: ScopeOrigin.from(
          "https://a.example",
          parser.parse("https://a.example"),
        ),
        pathPrefix: ScopePathPrefix.from("/"),
        allowPrivateNetwork: false,
      }),
    );
    const snapshotId = SnapshotId.from(id("a000"));
    database.snapshots.addSnapshot(
      {
        id: snapshotId,
        projectId,
        url: "https://a.example/",
        viewport: { width: 1280, height: 800 },
        section: null,
        capturedAt: "2026-11-30T10:00:00.000Z",
        complete: true,
        limitations: [],
      },
      [
        {
          id: EvidenceId.from(id("a100")),
          snapshotId,
          projectId,
          kind: "dom",
          mediaType: "text/html; charset=utf-8",
          byteSize: 1,
          sha256: String(n).repeat(64),
        },
      ],
    );
    database.jobs.add({
      id: JobId.from(id("a200")),
      projectId,
      sessionId: SessionId.from(id("9000")),
      kind: "scan",
      profile: "quick",
      viewports: ["desktop"],
      section: null,
      state: "queued",
      stage: null,
      targetUrl: "https://a.example/",
      createdAt: "2026-11-30T10:00:00.000Z",
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      limitations: [],
    });
    return projectId;
  }

  it("deletes a project and everything stored for it, and nothing of another project", () => {
    const database = openDatabase(databasePath());
    const erased = fill(database, firstId, 1);
    const kept = fill(database, secondId, 2);

    expect(database.eraseProject(erased)).toStrictEqual(["1".repeat(64)]);

    expect(database.projects.findById(erased)).toBeUndefined();
    expect(database.references.listReferences(erased)).toStrictEqual([]);
    expect(database.scopeGrants.listGrants(erased)).toStrictEqual([]);
    expect(database.snapshots.listSnapshots(erased, 10)).toStrictEqual([]);
    expect(database.jobs.list(erased, 10)).toStrictEqual([]);
    expect(database.snapshots.referencedDigests().has("1".repeat(64))).toBe(
      false,
    );

    expect(database.references.listReferences(kept)).toHaveLength(1);
    expect(database.scopeGrants.listGrants(kept)).toHaveLength(1);
    expect(database.snapshots.listSnapshots(kept, 10)).toHaveLength(1);
    expect(database.jobs.list(kept, 10)).toHaveLength(1);
    expect(database.snapshots.referencedDigests().has("2".repeat(64))).toBe(
      true,
    );
  });

  it("deletes nothing and answers undefined for a project that does not exist", () => {
    const database = openDatabase(databasePath());
    fill(database, secondId, 2);

    expect(database.eraseProject(ProjectId.from(firstId))).toBeUndefined();
    expect(database.snapshots.countSnapshots()).toBe(1);
  });
});
