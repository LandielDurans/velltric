import Database from "better-sqlite3";

import {
  type CaptureLimitation,
  captureLimitations,
  CaptureValidationError,
  type Evidence,
  EvidenceId,
  type EvidenceKind,
  evidenceKinds,
  evidenceMediaTypes,
  isSha256,
  ProjectId,
  ProjectNotFoundError,
  type Snapshot,
  SnapshotId,
  type SnapshotStore,
  WorkspaceValidationError,
} from "@velltric/core";

import { StoredSnapshotIntegrityError } from "./capture-storage-errors.js";

const snapshotColumns =
  "id, project_id, url, viewport_width, viewport_height, captured_at, complete, limitations";
const evidenceColumns =
  "id, snapshot_id, project_id, kind, media_type, byte_size, sha256";

/**
 * `SnapshotStore` on the Workspace database. It is created by
 * `SqliteWorkspaceDatabase`, which owns the connection. A snapshot and its
 * evidence are written in one transaction. Rows are checked when read: an
 * invalid one raises `StoredSnapshotIntegrityError` instead of being skipped.
 */
export class SqliteSnapshotStore implements SnapshotStore {
  readonly #database: Database.Database;
  readonly #insertSnapshot: Database.Statement<
    [string, string, string, number, number, string, number, string]
  >;
  readonly #insertEvidence: Database.Statement<
    [string, string, string, string, string, number, string]
  >;
  readonly #listSnapshots: Database.Statement<[string, number]>;
  readonly #findSnapshot: Database.Statement<[string]>;
  readonly #listEvidence: Database.Statement<[string]>;
  readonly #findEvidence: Database.Statement<[string]>;

  constructor(database: Database.Database) {
    this.#database = database;
    this.#insertSnapshot = database.prepare(
      `INSERT INTO snapshots (${snapshotColumns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#insertEvidence = database.prepare(
      `INSERT INTO evidence (${evidenceColumns}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#listSnapshots = database.prepare(
      `SELECT ${snapshotColumns} FROM snapshots WHERE project_id = ? ORDER BY captured_at DESC, id DESC LIMIT ?`,
    );
    this.#findSnapshot = database.prepare(
      `SELECT ${snapshotColumns} FROM snapshots WHERE id = ?`,
    );
    this.#listEvidence = database.prepare(
      `SELECT ${evidenceColumns} FROM evidence WHERE snapshot_id = ? ORDER BY CASE kind WHEN 'screenshot' THEN 0 WHEN 'dom' THEN 1 ELSE 2 END`,
    );
    this.#findEvidence = database.prepare(
      `SELECT ${evidenceColumns} FROM evidence WHERE id = ?`,
    );
  }

  addSnapshot(snapshot: Snapshot, evidence: readonly Evidence[]): void {
    for (const item of evidence) {
      if (
        !item.snapshotId.equals(snapshot.id) ||
        !item.projectId.equals(snapshot.projectId)
      ) {
        throw new TypeError(
          "Every evidence record must belong to the snapshot and its project.",
        );
      }
    }

    try {
      this.#database.transaction(() => {
        this.#insertSnapshot.run(
          snapshot.id.value,
          snapshot.projectId.value,
          snapshot.url,
          snapshot.viewport.width,
          snapshot.viewport.height,
          snapshot.capturedAt,
          snapshot.complete ? 1 : 0,
          JSON.stringify(snapshot.limitations),
        );
        for (const item of evidence) {
          this.#insertEvidence.run(
            item.id.value,
            item.snapshotId.value,
            item.projectId.value,
            item.kind,
            item.mediaType,
            item.byteSize,
            item.sha256,
          );
        }
      })();
    } catch (error) {
      if (
        error instanceof Database.SqliteError &&
        error.code === "SQLITE_CONSTRAINT_FOREIGNKEY"
      ) {
        throw new ProjectNotFoundError(snapshot.projectId);
      }
      throw error;
    }
  }

  listSnapshots(projectId: ProjectId, limit: number): readonly Snapshot[] {
    return this.#listSnapshots
      .all(projectId.value, limit)
      .map((row: unknown) => snapshotFromRow(row));
  }

  findSnapshot(id: SnapshotId): Snapshot | undefined {
    const row: unknown = this.#findSnapshot.get(id.value);
    return row === undefined ? undefined : snapshotFromRow(row);
  }

  listEvidence(snapshotId: SnapshotId): readonly Evidence[] {
    return this.#listEvidence
      .all(snapshotId.value)
      .map((row: unknown) => evidenceFromRow(row));
  }

  findEvidence(id: EvidenceId): Evidence | undefined {
    const row: unknown = this.#findEvidence.get(id.value);
    return row === undefined ? undefined : evidenceFromRow(row);
  }
}

/** Runs `build` and turns a domain failure into an integrity error. */
function checked<T>(build: () => T): T {
  try {
    return build();
  } catch (error) {
    if (
      error instanceof CaptureValidationError ||
      error instanceof WorkspaceValidationError
    ) {
      throw new StoredSnapshotIntegrityError({ cause: error });
    }
    throw error;
  }
}

function field(row: unknown, name: string): unknown {
  if (typeof row !== "object" || row === null || !(name in row)) {
    throw new StoredSnapshotIntegrityError();
  }
  return (row as Record<string, unknown>)[name];
}

function text(row: unknown, name: string): string {
  const value = field(row, name);
  if (typeof value !== "string") {
    throw new StoredSnapshotIntegrityError();
  }
  return value;
}

function integer(row: unknown, name: string, minimum: number): number {
  const value = field(row, name);
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  ) {
    throw new StoredSnapshotIntegrityError();
  }
  return value;
}

const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function snapshotFromRow(row: unknown): Snapshot {
  const capturedAt = text(row, "captured_at");
  const complete = integer(row, "complete", 0);
  const url = text(row, "url");
  let limitations: unknown;
  try {
    limitations = JSON.parse(text(row, "limitations"));
  } catch {
    throw new StoredSnapshotIntegrityError();
  }

  if (
    !isoTimestamp.test(capturedAt) ||
    Number.isNaN(Date.parse(capturedAt)) ||
    complete > 1 ||
    url.length === 0 ||
    url.length > 2048 ||
    !Array.isArray(limitations) ||
    !limitations.every(
      (item): item is CaptureLimitation =>
        typeof item === "string" &&
        (captureLimitations as readonly string[]).includes(item),
    ) ||
    new Set(limitations).size !== limitations.length
  ) {
    throw new StoredSnapshotIntegrityError();
  }

  return checked(() => ({
    id: SnapshotId.from(text(row, "id")),
    projectId: ProjectId.from(text(row, "project_id")),
    url,
    viewport: {
      width: integer(row, "viewport_width", 1),
      height: integer(row, "viewport_height", 1),
    },
    capturedAt,
    complete: complete === 1,
    limitations,
  }));
}

function evidenceFromRow(row: unknown): Evidence {
  const kind = text(row, "kind");
  const mediaType = text(row, "media_type");
  const sha256 = text(row, "sha256");

  if (
    !(evidenceKinds as readonly string[]).includes(kind) ||
    mediaType !== evidenceMediaTypes[kind as EvidenceKind] ||
    !isSha256(sha256)
  ) {
    throw new StoredSnapshotIntegrityError();
  }

  return checked(() => ({
    id: EvidenceId.from(text(row, "id")),
    snapshotId: SnapshotId.from(text(row, "snapshot_id")),
    projectId: ProjectId.from(text(row, "project_id")),
    kind: kind as EvidenceKind,
    mediaType,
    byteSize: integer(row, "byte_size", 0),
    sha256,
  }));
}
