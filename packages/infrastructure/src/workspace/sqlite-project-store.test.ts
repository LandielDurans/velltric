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
  Project,
  ProjectId,
  ProjectName,
  WorkspaceValidationError,
} from "@velltric/core";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  IncompatibleProjectDatabaseError,
  StoredProjectIntegrityError,
} from "./project-database-errors.js";
import { describeProjectStoreContract } from "./project-store-contract.test-support.js";
import { SqliteProjectStore } from "./sqlite-project-store.js";

const firstId = "01890000-0000-7000-8000-000000000001";
const secondId = "01890000-0000-7000-8000-000000000002";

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

function openStore(location: string): SqliteProjectStore {
  return track(SqliteProjectStore.open(location));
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

describeProjectStoreContract("SQLite in memory", () => openStore(":memory:"));

describeProjectStoreContract("SQLite file", () => {
  const location = databasePath();
  rmSync(location, { force: true });
  return openStore(location);
});

describe("SqliteProjectStore", () => {
  it("keeps projects after the database is closed and opened again", () => {
    const location = databasePath();
    const first = openStore(location);
    first.add(
      Project.create({
        id: ProjectId.from(firstId),
        name: ProjectName.from("Checkout redesign"),
      }),
    );
    first.close();

    const reopened = openStore(location);

    expect(reopened.findById(ProjectId.from(firstId))?.name.value).toBe(
      "Checkout redesign",
    );
  });

  it("creates the schema and schema version 1 in an empty database", () => {
    const location = databasePath();
    openStore(location).close();

    const raw = openRaw(location);

    expect(raw.pragma("user_version", { simple: true })).toBe(1);
    expect(
      raw
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
        .pluck()
        .all(),
    ).toStrictEqual(["projects"]);
  });

  it("refuses a newer schema version and leaves the database unmodified", () => {
    const location = databasePath();
    const raw = openRaw(location);
    raw.exec("CREATE TABLE projects (id TEXT, name TEXT, extra TEXT)");
    raw.pragma("user_version = 2");
    raw.close();
    const before = fileDigest(location);

    const error = thrownBy(() => openStore(location));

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

    const error = thrownBy(() => openStore(location));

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

      const error = thrownBy(() => track(SqliteProjectStore.open(location)));

      expect(error).toBeInstanceOf(IncompatibleProjectDatabaseError);
      expect(error).toHaveProperty("reason", "not_a_project_database");
      expect(fileDigest(location)).toBe(before);
    },
  );

  it.each(["", "  "])("rejects the blank location %j", (location) => {
    expect(() => track(SqliteProjectStore.open(location))).toThrow(TypeError);
  });

  it("stores the display name in a STRICT text column", () => {
    const location = databasePath();
    openStore(location).close();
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
      raw.pragma("user_version = 2");
      raw.close();

      thrownBy(() => track(SqliteProjectStore.open(location)));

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
    raw.pragma("user_version = 2");
    raw.close();

    thrownBy(() => track(SqliteProjectStore.open(location)));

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
      openStore(location).close();
      const raw = openRaw(location);
      const insert = raw.prepare(
        "INSERT INTO projects (id, name) VALUES (?, ?)",
      );
      for (const [id, name] of rows) {
        insert.run(id, name);
      }
      raw.close();
      return openStore(location);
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
    const store = openStore(":memory:");

    store.close();

    expect(() => store.list()).toThrow();
  });
});
