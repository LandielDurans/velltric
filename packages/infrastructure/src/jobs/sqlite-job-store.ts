import Database from "better-sqlite3";

import {
  blockedOriginLimit,
  CaptureValidationError,
  BlueprintId,
  isFinished,
  isSectionSelector,
  type Job,
  type JobErrorCode,
  jobErrorCodes,
  JobId,
  JobsValidationError,
  type JobStage,
  jobStages,
  type JobState,
  jobStates,
  partialScanLimitations,
  ProjectId,
  ProjectNotFoundError,
  reportedOrigins,
  type ScanCapture,
  type ScanLimitation,
  type ScanProfile,
  scanProfiles,
  type ScanResult,
  SessionId,
  SnapshotId,
  type JobStore,
  planScan,
  WorkspaceValidationError,
} from "@velltric/core";

import { StoredJobIntegrityError } from "./stored-job-integrity-error.js";

const columns =
  "id, project_id, session_id, kind, profile, viewports, section, state, stage, target_url, created_at, started_at, finished_at, result, error, limitations";

/**
 * `JobStore` on the Workspace database. It is created by
 * `SqliteWorkspaceDatabase`, which owns the connection. Rows are checked when
 * read, fields and the agreement between state, times, result and error: an
 * invalid one raises `StoredJobIntegrityError` instead of being skipped.
 */
export class SqliteJobStore implements JobStore {
  readonly #insert: Database.Statement<
    [
      string,
      string,
      string,
      string,
      string,
      string,
      string | null,
      string,
      string | null,
      string,
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      string,
    ]
  >;
  readonly #update: Database.Statement<
    [
      string,
      string | null,
      string | null,
      string | null,
      string | null,
      string | null,
      string,
      string,
    ]
  >;
  readonly #find: Database.Statement<[string]>;
  readonly #list: Database.Statement<[string, number]>;
  readonly #interrupt: Database.Statement<[string]>;

  constructor(database: Database.Database) {
    this.#insert = database.prepare(
      `INSERT INTO jobs (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.#update = database.prepare(
      "UPDATE jobs SET state = ?, stage = ?, started_at = ?, finished_at = ?, result = ?, error = ?, limitations = ? WHERE id = ?",
    );
    this.#find = database.prepare(`SELECT ${columns} FROM jobs WHERE id = ?`);
    this.#list = database.prepare(
      `SELECT ${columns} FROM jobs WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
    );
    this.#interrupt = database.prepare(
      "UPDATE jobs SET state = 'interrupted', finished_at = ? WHERE state IN ('queued', 'running', 'cancelling')",
    );
  }

  add(job: Job): void {
    try {
      this.#insert.run(
        job.id.value,
        job.projectId.value,
        job.sessionId.value,
        job.kind,
        job.profile,
        JSON.stringify(job.viewports),
        job.section,
        job.state,
        job.stage,
        job.targetUrl,
        job.createdAt,
        job.startedAt,
        job.finishedAt,
        job.result === null ? null : JSON.stringify(job.result),
        job.error,
        JSON.stringify(job.limitations),
      );
    } catch (error) {
      if (
        error instanceof Database.SqliteError &&
        error.code === "SQLITE_CONSTRAINT_FOREIGNKEY"
      ) {
        throw new ProjectNotFoundError(job.projectId);
      }
      throw error;
    }
  }

  save(job: Job): void {
    const changed = this.#update.run(
      job.state,
      job.stage,
      job.startedAt,
      job.finishedAt,
      job.result === null ? null : JSON.stringify(job.result),
      job.error,
      JSON.stringify(job.limitations),
      job.id.value,
    ).changes;

    if (changed !== 1) {
      throw new TypeError("Only a stored job can be saved.");
    }
  }

  find(id: JobId): Job | undefined {
    const row: unknown = this.#find.get(id.value);
    return row === undefined ? undefined : jobFromRow(row);
  }

  list(projectId: ProjectId, limit: number): readonly Job[] {
    return this.#list
      .all(projectId.value, limit)
      .map((row: unknown) => jobFromRow(row));
  }

  interruptUnfinished(finishedAt: string): number {
    return this.#interrupt.run(finishedAt).changes;
  }
}

function field(row: unknown, name: string): unknown {
  if (typeof row !== "object" || row === null || !(name in row)) {
    throw new StoredJobIntegrityError();
  }
  return (row as Record<string, unknown>)[name];
}

function text(row: unknown, name: string): string {
  const value = field(row, name);
  if (typeof value !== "string") {
    throw new StoredJobIntegrityError();
  }
  return value;
}

function optionalText(row: unknown, name: string): string | null {
  const value = field(row, name);
  if (value !== null && typeof value !== "string") {
    throw new StoredJobIntegrityError();
  }
  return value;
}

/** A real instant, written as `toISOString` writes it. */
function isTimestamp(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function json(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new StoredJobIntegrityError();
  }
}

/** Whether `build` accepts the value as a domain identifier. */
function isId(value: unknown, build: (text: string) => unknown): boolean {
  if (typeof value !== "string") {
    return false;
  }
  try {
    build(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * A URL as a job records it: `http` or `https`, an origin and a path, with
 * no credentials, query string or fragment, at most 2048 characters.
 */
const isRecordedUrl = (value: string) =>
  value.length <= 2048 && /^https?:\/\/[^/?#@]+(?:\/[^?#]*)?$/.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * One capture of a stored result. A listed capture has every field. A
 * result written before viewports existed is a single capture without
 * `viewport` (it was taken at `desktop`), and one written before blocked
 * origins were reported has none of them either. Its viewport is checked
 * against the job's plan by `resultFrom`.
 */
function captureFrom(value: unknown, listed: boolean): ScanCapture {
  if (
    !isRecord(value) ||
    (listed
      ? Object.keys(value).length !== 7 ||
        !("viewport" in value) ||
        !("blockedOrigins" in value)
      : "viewport" in value ||
        Object.keys(value).length !==
          5 + ("blockedOrigins" in value ? 1 : 0)) ||
    !(
      value["viewport"] === undefined || typeof value["viewport"] === "string"
    ) ||
    typeof value["url"] !== "string" ||
    !isRecordedUrl(value["url"]) ||
    !(
      value["status"] === null ||
      (Number.isSafeInteger(value["status"]) &&
        (value["status"] as number) >= 100 &&
        (value["status"] as number) <= 599)
    ) ||
    !Number.isSafeInteger(value["blockedRequests"]) ||
    (value["blockedRequests"] as number) < 0 ||
    !(
      value["blockedOrigins"] === undefined ||
      (Array.isArray(value["blockedOrigins"]) &&
        value["blockedOrigins"].length <= blockedOriginLimit &&
        value["blockedOrigins"].every(
          (origin) =>
            typeof origin === "string" &&
            reportedOrigins([origin])[0] === origin,
        ))
    ) ||
    !isId(value["snapshotId"], (id) => SnapshotId.from(id)) ||
    !(
      value["blueprintId"] === null ||
      isId(value["blueprintId"], (id) => BlueprintId.from(id))
    )
  ) {
    throw new StoredJobIntegrityError();
  }

  return {
    viewport: value["viewport"] ?? "desktop",
    url: value["url"],
    status: value["status"] as number | null,
    blockedRequests: value["blockedRequests"] as number,
    blockedOrigins: (value["blockedOrigins"] ?? []) as string[],
    snapshotId: value["snapshotId"] as string,
    blueprintId: value["blueprintId"] as string | null,
  };
}

/**
 * A stored result: `{ captures }`, one or more captures at viewports of the
 * job's plan, in its order, or, written before viewports existed, a single
 * capture's fields, read as one `desktop` capture.
 */
function resultFrom(value: unknown, viewports: readonly string[]): ScanResult {
  if (!isRecord(value)) {
    throw new StoredJobIntegrityError();
  }
  let captures: ScanCapture[];
  if ("captures" in value) {
    const listed = value["captures"];
    if (
      Object.keys(value).length !== 1 ||
      !Array.isArray(listed) ||
      listed.length === 0
    ) {
      throw new StoredJobIntegrityError();
    }
    captures = listed.map((capture) => captureFrom(capture, true));
  } else {
    captures = [captureFrom(value, false)];
  }
  // Each capture is at a later viewport of the plan than the one before.
  let next = 0;
  for (const capture of captures) {
    const position = viewports.indexOf(capture.viewport, next);
    if (position === -1) {
      throw new StoredJobIntegrityError();
    }
    next = position + 1;
  }
  return { captures };
}

/**
 * A job's profile and plan as stored. `basic`, the Foundation's only
 * profile, reads as `quick` when it observed desktop only, and otherwise as
 * `custom`: a `basic` scan could name viewports since VLT-ANL-001, and its
 * plan holds those it captured. The plan must be what `planScan` makes of
 * the profile: the profile's own viewports, or for `custom` one to three
 * distinct names or sizes, written as `viewportLabel` writes them, in order.
 */
function planFrom(
  stored: string,
  viewports: unknown,
): { readonly profile: ScanProfile; readonly viewports: readonly string[] } {
  const desktopOnly =
    Array.isArray(viewports) &&
    viewports.length === 1 &&
    viewports[0] === "desktop";
  const profile =
    stored === "basic" ? (desktopOnly ? "quick" : "custom") : stored;
  if (
    !(scanProfiles as readonly string[]).includes(profile) ||
    !Array.isArray(viewports) ||
    !viewports.every((label) => typeof label === "string")
  ) {
    throw new StoredJobIntegrityError();
  }
  const plan = planScan(profile, profile === "custom" ? viewports : undefined);
  if (
    typeof plan === "string" ||
    plan.labels.length !== viewports.length ||
    plan.labels.some((label, index) => label !== viewports[index])
  ) {
    throw new StoredJobIntegrityError();
  }
  return { profile: plan.profile, viewports: plan.labels };
}

function jobFromRow(row: unknown): Job {
  const state = text(row, "state");
  const stage = optionalText(row, "stage");
  const kind = text(row, "kind");
  const plan = planFrom(text(row, "profile"), json(text(row, "viewports")));
  const section = optionalText(row, "section");
  const targetUrl = text(row, "target_url");
  const createdAt = text(row, "created_at");
  const startedAt = optionalText(row, "started_at");
  const finishedAt = optionalText(row, "finished_at");
  const resultText = optionalText(row, "result");
  const error = optionalText(row, "error");
  const limitations = json(text(row, "limitations"));

  if (
    !(jobStates as readonly string[]).includes(state) ||
    !(stage === null || (jobStages as readonly string[]).includes(stage)) ||
    kind !== "scan" ||
    (section !== null && !isSectionSelector(section)) ||
    !isRecordedUrl(targetUrl) ||
    ![createdAt, startedAt, finishedAt].every(
      (time) => time === null || isTimestamp(time),
    ) ||
    !(error === null || (jobErrorCodes as readonly string[]).includes(error)) ||
    !Array.isArray(limitations) ||
    !limitations.every(
      (item): item is ScanLimitation =>
        typeof item === "string" &&
        (partialScanLimitations as readonly string[]).includes(item),
    ) ||
    new Set(limitations).size !== limitations.length ||
    // A job is finished exactly when it has a finish time, has failed
    // exactly when it has an error, and has a result only when it stored a
    // capture.
    isFinished(state as JobState) !== (finishedAt !== null) ||
    (state === "failed") !== (error !== null) ||
    (state === "completed" || state === "partial") !== (resultText !== null) ||
    (state === "partial") !== limitations.length > 0 ||
    // Only a job that never ran lacks a start time and a stage.
    (state === "queued" && (startedAt !== null || stage !== null)) ||
    (!["queued", "cancelled", "interrupted"].includes(state) &&
      (startedAt === null || stage === null)) ||
    // Times are in order.
    (startedAt !== null && startedAt < createdAt) ||
    (finishedAt !== null && finishedAt < (startedAt ?? createdAt))
  ) {
    throw new StoredJobIntegrityError();
  }

  const result =
    resultText === null ? null : resultFrom(json(resultText), plan.viewports);
  // A completed job captured every viewport of its plan.
  if (
    state === "completed" &&
    result?.captures.length !== plan.viewports.length
  ) {
    throw new StoredJobIntegrityError();
  }

  try {
    return {
      id: JobId.from(text(row, "id")),
      projectId: ProjectId.from(text(row, "project_id")),
      sessionId: SessionId.from(text(row, "session_id")),
      kind: "scan",
      profile: plan.profile,
      viewports: plan.viewports,
      section,
      state: state as JobState,
      stage: stage as JobStage | null,
      targetUrl,
      createdAt,
      startedAt,
      finishedAt,
      result,
      error: error as JobErrorCode | null,
      limitations,
    };
  } catch (failure) {
    if (
      failure instanceof JobsValidationError ||
      failure instanceof CaptureValidationError ||
      failure instanceof WorkspaceValidationError
    ) {
      throw new StoredJobIntegrityError({ cause: failure });
    }
    throw failure;
  }
}
