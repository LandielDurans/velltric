import Database from "better-sqlite3";

import {
  type Blueprint,
  type BlueprintId,
  blueprintLimits,
  type CaptureLimitation,
  captureLimitations,
  CaptureValidationError,
  type Evidence,
  EvidenceId,
  type EvidenceKind,
  evidenceKinds,
  evidenceMediaTypes,
  isSectionSelector,
  isSha256,
  ProjectId,
  parseBlueprint,
  ProjectNotFoundError,
  type Snapshot,
  SnapshotId,
  type SnapshotStore,
  type Viewport,
  WorkspaceValidationError,
} from "@velltric/core";

import { StoredSnapshotIntegrityError } from "./capture-storage-errors.js";

const snapshotColumns =
  "id, project_id, url, viewport_width, viewport_height, section, captured_at, complete, limitations";
const evidenceColumns =
  "id, snapshot_id, project_id, kind, media_type, byte_size, sha256";
const blueprintColumns =
  "id, project_id, snapshot_id, schema_version, kind, derived_at, content";

/**
 * `SnapshotStore` on the Workspace database. It is created by
 * `SqliteWorkspaceDatabase`, which owns the connection. A snapshot, its
 * evidence and its blueprint are written in one transaction. Rows are checked
 * when read, a blueprint against the blueprint schema and its own columns: an
 * invalid one raises `StoredSnapshotIntegrityError` instead of being skipped.
 */
export class SqliteSnapshotStore implements SnapshotStore {
  readonly #database: Database.Database;
  readonly #insertSnapshot: Database.Statement<
    [
      string,
      string,
      string,
      number,
      number,
      string | null,
      string,
      number,
      string,
    ]
  >;
  readonly #insertEvidence: Database.Statement<
    [string, string, string, string, string, number, string]
  >;
  readonly #listSnapshots: Database.Statement<[string, number]>;
  readonly #findSnapshot: Database.Statement<[string]>;
  readonly #listEvidence: Database.Statement<[string]>;
  readonly #findEvidence: Database.Statement<[string]>;
  readonly #insertBlueprint: Database.Statement<
    [string, string, string, number, string, string, string]
  >;
  readonly #findBlueprint: Database.Statement<[string]>;
  readonly #findBlueprintOfSnapshot: Database.Statement<[string]>;
  readonly #findLatestBlueprint: Database.Statement<[string]>;
  readonly #findLatestBlueprintAt: Database.Statement<[string, number, number]>;
  readonly #snapshotDigests: Database.Statement<[string]>;
  readonly #deleteBlueprintOf: Database.Statement<[string]>;
  readonly #deleteEvidenceOf: Database.Statement<[string]>;
  readonly #deleteSnapshot: Database.Statement<[string]>;
  readonly #allDigests: Database.Statement<[]>;
  readonly #digestsAmong: Database.Statement<[string]>;
  readonly #countSnapshots: Database.Statement<[]>;

  constructor(database: Database.Database) {
    this.#database = database;
    this.#snapshotDigests = database.prepare(
      "SELECT DISTINCT sha256 FROM evidence WHERE snapshot_id = ?",
    );
    this.#deleteBlueprintOf = database.prepare(
      "DELETE FROM blueprints WHERE snapshot_id = ?",
    );
    this.#deleteEvidenceOf = database.prepare(
      "DELETE FROM evidence WHERE snapshot_id = ?",
    );
    this.#deleteSnapshot = database.prepare(
      "DELETE FROM snapshots WHERE id = ?",
    );
    this.#allDigests = database.prepare("SELECT DISTINCT sha256 FROM evidence");
    this.#digestsAmong = database.prepare(
      "SELECT DISTINCT sha256 FROM evidence WHERE sha256 IN (SELECT value FROM json_each(?))",
    );
    this.#countSnapshots = database.prepare("SELECT count(*) FROM snapshots");
    this.#insertSnapshot = database.prepare(
      `INSERT INTO snapshots (${snapshotColumns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    this.#insertBlueprint = database.prepare(
      `INSERT INTO blueprints (${blueprintColumns}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#findBlueprint = database.prepare(
      `SELECT ${blueprintColumns} FROM blueprints WHERE id = ?`,
    );
    this.#findBlueprintOfSnapshot = database.prepare(
      `SELECT ${blueprintColumns} FROM blueprints WHERE snapshot_id = ?`,
    );
    this.#findLatestBlueprint = database.prepare(
      `SELECT ${blueprintColumns
        .split(", ")
        .map((column) => `b.${column}`)
        .join(
          ", ",
        )} FROM blueprints b JOIN snapshots s ON s.id = b.snapshot_id WHERE b.project_id = ? AND s.section IS NULL ORDER BY s.captured_at DESC, s.id DESC LIMIT 1`,
    );
    this.#findLatestBlueprintAt = database.prepare(
      `SELECT ${blueprintColumns
        .split(", ")
        .map((column) => `b.${column}`)
        .join(
          ", ",
        )} FROM blueprints b JOIN snapshots s ON s.id = b.snapshot_id WHERE b.project_id = ? AND s.section IS NULL AND s.viewport_width = ? AND s.viewport_height = ? ORDER BY s.captured_at DESC, s.id DESC LIMIT 1`,
    );
  }

  addSnapshot(
    snapshot: Snapshot,
    evidence: readonly Evidence[],
    blueprint?: Blueprint,
  ): void {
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
    const content =
      blueprint === undefined ? undefined : JSON.stringify(blueprint);
    if (
      blueprint !== undefined &&
      (blueprint.projectId !== snapshot.projectId.value ||
        blueprint.provenance.snapshotId !== snapshot.id.value)
    ) {
      throw new TypeError(
        "The blueprint must belong to the snapshot and its project.",
      );
    }
    if (
      content !== undefined &&
      Buffer.byteLength(content) > blueprintLimits.contentBytes
    ) {
      throw new RangeError("The blueprint is larger than its limit.");
    }

    try {
      this.#database.transaction(() => {
        this.#insertSnapshot.run(
          snapshot.id.value,
          snapshot.projectId.value,
          snapshot.url,
          snapshot.viewport.width,
          snapshot.viewport.height,
          snapshot.section,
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
        if (blueprint !== undefined && content !== undefined) {
          this.#insertBlueprint.run(
            blueprint.id,
            blueprint.projectId,
            blueprint.provenance.snapshotId,
            blueprint.schemaVersion,
            blueprint.kind,
            blueprint.provenance.derivedAt,
            content,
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

  findBlueprint(id: BlueprintId): Blueprint | undefined {
    const row: unknown = this.#findBlueprint.get(id.value);
    return row === undefined ? undefined : blueprintFromRow(row);
  }

  findBlueprintOfSnapshot(snapshotId: SnapshotId): Blueprint | undefined {
    const row: unknown = this.#findBlueprintOfSnapshot.get(snapshotId.value);
    return row === undefined ? undefined : blueprintFromRow(row);
  }

  findLatestBlueprint(
    projectId: ProjectId,
    viewport?: Viewport,
  ): Blueprint | undefined {
    const row: unknown =
      viewport === undefined
        ? this.#findLatestBlueprint.get(projectId.value)
        : this.#findLatestBlueprintAt.get(
            projectId.value,
            viewport.width,
            viewport.height,
          );
    return row === undefined ? undefined : blueprintFromRow(row);
  }

  deleteSnapshot(id: SnapshotId): readonly string[] | undefined {
    return this.#database.transaction(() => {
      const digests = this.#snapshotDigests
        .pluck()
        .all(id.value)
        .filter((digest): digest is string => typeof digest === "string");
      this.#deleteBlueprintOf.run(id.value);
      this.#deleteEvidenceOf.run(id.value);
      return this.#deleteSnapshot.run(id.value).changes === 1
        ? digests
        : undefined;
    })();
  }

  referencedDigests(among?: readonly string[]): ReadonlySet<string> {
    const rows =
      among === undefined
        ? this.#allDigests.pluck().all()
        : this.#digestsAmong.pluck().all(JSON.stringify(among));
    return new Set(
      rows.filter((digest): digest is string => typeof digest === "string"),
    );
  }

  countSnapshots(): number {
    const count: unknown = this.#countSnapshots.pluck().get();
    return typeof count === "number" ? count : 0;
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
  const section = field(row, "section");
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
    (section !== null && !isSectionSelector(section)) ||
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
    section,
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

/**
 * A stored blueprint: its content must be a valid blueprint, and the columns
 * it is found by must say the same as the content.
 */
function blueprintFromRow(row: unknown): Blueprint {
  let content: unknown;
  try {
    content = JSON.parse(text(row, "content"));
  } catch {
    throw new StoredSnapshotIntegrityError();
  }
  const blueprint = checked(() => parseBlueprint(content));

  if (
    text(row, "id") !== blueprint.id ||
    text(row, "project_id") !== blueprint.projectId ||
    text(row, "snapshot_id") !== blueprint.provenance.snapshotId ||
    integer(row, "schema_version", 1) !== blueprint.schemaVersion ||
    text(row, "kind") !== blueprint.kind ||
    text(row, "derived_at") !== blueprint.provenance.derivedAt
  ) {
    throw new StoredSnapshotIntegrityError();
  }

  return blueprint;
}
