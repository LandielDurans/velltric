import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { dataFiles } from "./data-directory.js";
import {
  type DaemonState,
  isMissingFile,
  parseJson,
  readDaemonState,
  removeDaemonState,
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
const startupGraceMilliseconds = 3000;
const startupPollMilliseconds = 100;

/**
 * Takes the single-instance lock of the data directory.
 *
 * The lock is created exclusively. An existing lock is stale when its process
 * is not alive, or when it is alive but its state file is missing (after a
 * startup grace period) or its health check does not answer with the
 * recorded instance. A stale lock and state are removed and the lock is taken.
 * Otherwise `DaemonAlreadyRunningError` is thrown.
 */
export async function acquireInstanceLock(
  dataDirectory: string,
  record: LockRecord,
  probes: LockProbes,
): Promise<void> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (await tryCreateLock(dataDirectory, record)) {
      return;
    }

    if (!(await isStale(dataDirectory, probes))) {
      throw new DaemonAlreadyRunningError();
    }

    await removeDaemonState(dataDirectory);
    await rm(lockPath(dataDirectory), { force: true });
  }

  // Another process took the lock between the removal and our second attempt.
  throw new DaemonAlreadyRunningError();
}

/** Removes the lock if it still belongs to this instance. */
export async function releaseInstanceLock(
  dataDirectory: string,
  record: LockRecord,
): Promise<void> {
  const current = await readLock(dataDirectory);

  if (current?.instanceId === record.instanceId) {
    await rm(lockPath(dataDirectory), { force: true });
  }
}

function lockPath(dataDirectory: string): string {
  return join(dataDirectory, dataFiles.lock);
}

async function tryCreateLock(
  dataDirectory: string,
  record: LockRecord,
): Promise<boolean> {
  try {
    await writeFile(lockPath(dataDirectory), JSON.stringify(record), {
      flag: "wx",
      mode: 0o600,
    });
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return false;
    }

    throw error;
  }
}

async function readLock(
  dataDirectory: string,
): Promise<LockRecord | undefined> {
  try {
    const parsed = lockSchema.safeParse(
      parseJson(await readFile(lockPath(dataDirectory), "utf8")),
    );

    return parsed.success ? parsed.data : undefined;
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }

    throw error;
  }
}

async function isStale(
  dataDirectory: string,
  probes: LockProbes,
): Promise<boolean> {
  const lock = await readLock(dataDirectory);

  if (lock === undefined || !probes.isProcessAlive(lock.pid)) {
    return true;
  }

  // The owner may still be starting: it writes its state once it listens.
  for (
    let waited = 0;
    waited <= startupGraceMilliseconds;
    waited += startupPollMilliseconds
  ) {
    const state = await readDaemonState(dataDirectory);

    if (state !== undefined) {
      return !(
        state.instanceId === lock.instanceId &&
        (await probes.answersHealth(state))
      );
    }

    if (!probes.isProcessAlive(lock.pid)) {
      return true;
    }

    await probes.pause(startupPollMilliseconds);
  }

  return true;
}
