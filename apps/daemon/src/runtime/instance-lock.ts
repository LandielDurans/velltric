import { randomBytes } from "node:crypto";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { dataFiles } from "@velltric/client/node";
import {
  type DaemonState,
  isMissingFile,
  parseJson,
  readDaemonState,
  removeDaemonStateOf,
} from "./state-file.js";

const lockSchema = z.strictObject({
  pid: z.number().int().positive(),
  instanceId: z.string().min(1),
});

export type LockRecord = z.infer<typeof lockSchema>;

/** Raised when another daemon is running with the same data directory. */
export class DaemonAlreadyRunningError extends Error {
  constructor() {
    super("A Velltric daemon is already running with this data directory.");
    this.name = "DaemonAlreadyRunningError";
  }
}

export interface LockProbes {
  /** Whether a process with this identifier exists. */
  isProcessAlive(pid: number): boolean;
  /** Whether the daemon described by the state answers health with its instance. */
  answersHealth(state: DaemonState): Promise<boolean>;
  /** Waits before checking a starting instance again. */
  pause(milliseconds: number): Promise<void>;
}

/** How long an instance may hold the lock before it writes its state. */
export const startupGraceMilliseconds = 3000;
const startupPollMilliseconds = 100;
const maximumAttempts = 10;
const retryPauseMilliseconds = 25;

/**
 * Takes the single-instance lock of the data directory.
 *
 * The lock is created atomically with its content (a temporary file linked to
 * `daemon.lock`), so no reader sees an empty lock. An existing lock is stale
 * when its process is not alive, or when it is alive but its state file is
 * missing after a startup grace period, or its health check does not answer
 * with the recorded instance. A stale lock is taken over by renaming it away
 * and checking that the renamed file is still the lock judged stale, so two
 * starts racing over the same stale lock cannot both win.
 */
export async function acquireInstanceLock(
  dataDirectory: string,
  record: LockRecord,
  probes: LockProbes,
): Promise<void> {
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    if (await tryCreateLock(dataDirectory, record)) {
      return;
    }

    const holder = await readLock(dataDirectory);

    if (holder === "missing") {
      continue;
    }

    if (!(await isStale(dataDirectory, holder, probes))) {
      throw new DaemonAlreadyRunningError();
    }

    await takeOverStaleLock(dataDirectory, holder);
    await probes.pause(retryPauseMilliseconds);
  }

  throw new DaemonAlreadyRunningError();
}

/** Whether `daemon.lock` still records this instance. */
export async function holdsInstanceLock(
  dataDirectory: string,
  record: LockRecord,
): Promise<boolean> {
  const current = await readLock(dataDirectory);

  return (
    typeof current === "object" && current.instanceId === record.instanceId
  );
}

/** Removes the lock if it still belongs to this instance. */
export async function releaseInstanceLock(
  dataDirectory: string,
  record: LockRecord,
): Promise<void> {
  if (await holdsInstanceLock(dataDirectory, record)) {
    await rm(lockPath(dataDirectory), { force: true });
  }
}

function lockPath(dataDirectory: string): string {
  return join(dataDirectory, dataFiles.lock);
}

function uniquePath(dataDirectory: string, suffix: string): string {
  return join(
    dataDirectory,
    `.${dataFiles.lock}.${randomBytes(6).toString("hex")}.${suffix}`,
  );
}

function hasCode(error: unknown, ...codes: string[]): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    codes.includes(error.code)
  );
}

/**
 * File system errors that mean "another start is changing the lock right
 * now". Windows reports concurrent renames, links and deletions of the same
 * names with these codes; the caller starts over instead of failing.
 */
const contentionCodes = ["ENOENT", "EEXIST", "EPERM", "EACCES", "EBUSY"];

async function tryCreateLock(
  dataDirectory: string,
  record: LockRecord,
): Promise<boolean> {
  const temporary = uniquePath(dataDirectory, "tmp");

  try {
    await writeFile(temporary, JSON.stringify(record), {
      flag: "wx",
      mode: 0o600,
    });
    await link(temporary, lockPath(dataDirectory));
    return true;
  } catch (error) {
    // The temporary file was written, so a failing link means the lock name
    // is taken or is being changed by another start.
    if (hasCode(error, ...contentionCodes)) {
      return false;
    }

    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Reads the lock. Returns `"missing"` when there is none and `"invalid"` when
 * it exists but does not hold a valid record.
 */
async function readLock(
  dataDirectory: string,
  path = lockPath(dataDirectory),
): Promise<LockRecord | "missing" | "invalid"> {
  try {
    const parsed = lockSchema.safeParse(
      parseJson(await readFile(path, "utf8")),
    );

    return parsed.success ? parsed.data : "invalid";
  } catch (error) {
    if (isMissingFile(error)) {
      return "missing";
    }

    throw error;
  }
}

async function isStale(
  dataDirectory: string,
  holder: LockRecord | "invalid",
  probes: LockProbes,
): Promise<boolean> {
  if (holder === "invalid" || !probes.isProcessAlive(holder.pid)) {
    return true;
  }

  // The holder may still be starting: it writes its state once it listens.
  for (
    let waited = 0;
    waited <= startupGraceMilliseconds;
    waited += startupPollMilliseconds
  ) {
    const state = await readDaemonState(dataDirectory);

    if (state?.instanceId === holder.instanceId) {
      return !(await probes.answersHealth(state));
    }

    if (!probes.isProcessAlive(holder.pid)) {
      return true;
    }

    await probes.pause(startupPollMilliseconds);
  }

  return true;
}

/**
 * Moves the stale lock out of the way atomically. If the moved file is not
 * the lock that was judged stale, another start replaced it in the meantime:
 * it is put back and the caller starts over.
 */
async function takeOverStaleLock(
  dataDirectory: string,
  stale: LockRecord | "invalid",
): Promise<void> {
  const moved = uniquePath(dataDirectory, "stale");

  try {
    await rename(lockPath(dataDirectory), moved);
  } catch (error) {
    if (hasCode(error, ...contentionCodes)) {
      return;
    }

    throw error;
  }

  try {
    const content = await readLock(dataDirectory, moved);
    const isJudgedLock =
      stale === "invalid"
        ? content === "invalid"
        : typeof content === "object" &&
          content.instanceId === stale.instanceId;

    if (isJudgedLock) {
      if (stale !== "invalid") {
        await removeDaemonStateOf(dataDirectory, stale.instanceId);
      }
      return;
    }

    // Put the other start's lock back. If that fails, the other start may
    // lose its lock; it then gives up before publishing its state, because
    // it checks that it still holds the lock. Either way the caller starts
    // over.
    try {
      await link(moved, lockPath(dataDirectory));
    } catch (error) {
      if (!hasCode(error, ...contentionCodes)) {
        throw error;
      }
    }
  } finally {
    await rm(moved, { force: true });
  }
}
