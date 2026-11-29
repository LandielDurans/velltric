import { randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  type DaemonAdminState,
  daemonAdminStateSchema,
  type DaemonState,
  daemonStateSchema,
} from "@velltric/contracts";
import { dataFiles } from "@velltric/client/node";

export type { DaemonAdminState, DaemonState };

/** File mode used on Linux. Windows ignores it and relies on the profile ACL. */
const privateFileMode = 0o600;

/**
 * Writes `daemon.json` atomically: the content goes to a temporary file in the
 * same directory, which is then renamed over the target. A reader sees the
 * previous file or the complete new one, never a partial file.
 */
export async function writeDaemonState(
  dataDirectory: string,
  state: DaemonState,
): Promise<void> {
  await writePrivateJson(dataDirectory, dataFiles.state, state);
}

/**
 * Writes `daemon-admin.json` atomically and readable by its owner only on
 * Linux, like `daemon.json`. It holds the admin token.
 */
export async function writeDaemonAdminState(
  dataDirectory: string,
  state: DaemonAdminState,
): Promise<void> {
  await writePrivateJson(dataDirectory, dataFiles.adminState, state);
}

async function writePrivateJson(
  dataDirectory: string,
  fileName: string,
  content: unknown,
): Promise<void> {
  const target = join(dataDirectory, fileName);
  const temporary = join(
    dataDirectory,
    `.${fileName}.${randomBytes(6).toString("hex")}.tmp`,
  );

  try {
    await writeFile(temporary, `${JSON.stringify(content, null, 2)}\n`, {
      flag: "wx",
      mode: privateFileMode,
    });
    await renameWithRetry(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Reads `daemon.json`. Returns `undefined` when the file is missing or is not
 * a valid state of schema version 1.
 */
export async function readDaemonState(
  dataDirectory: string,
): Promise<DaemonState | undefined> {
  let text: string;

  try {
    text = await readFile(join(dataDirectory, dataFiles.state), "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }

    throw error;
  }

  const parsed = daemonStateSchema.safeParse(parseJson(text));

  return parsed.success ? parsed.data : undefined;
}

/**
 * Removes `daemon.json` if it records the given instance, or if it is not a
 * valid state. A state written by another instance is left alone.
 */
export async function removeDaemonStateOf(
  dataDirectory: string,
  instanceId: string,
): Promise<void> {
  await removeFileOf(dataDirectory, dataFiles.state, instanceId, (content) => {
    const parsed = daemonStateSchema.safeParse(content);
    return parsed.success ? parsed.data.instanceId : undefined;
  });
}

/**
 * Removes `daemon-admin.json` if it records the given instance, or if it is
 * not valid. One written by another instance is left alone.
 */
export async function removeDaemonAdminStateOf(
  dataDirectory: string,
  instanceId: string,
): Promise<void> {
  await removeFileOf(
    dataDirectory,
    dataFiles.adminState,
    instanceId,
    (content) => {
      const parsed = daemonAdminStateSchema.safeParse(content);
      return parsed.success ? parsed.data.instanceId : undefined;
    },
  );
}

async function removeFileOf(
  dataDirectory: string,
  fileName: string,
  instanceId: string,
  ownerOf: (content: unknown) => string | undefined,
): Promise<void> {
  const path = join(dataDirectory, fileName);
  let text: string;

  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return;
    }

    throw error;
  }

  const owner = ownerOf(parseJson(text));

  if (owner === undefined || owner === instanceId) {
    await rm(path, { force: true });
  }
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// On Windows, a rename over a file that another process has open briefly can
// fail with EPERM, EACCES or EBUSY; it succeeds once the reader closes it.
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const transient =
        error instanceof Error &&
        "code" in error &&
        (error.code === "EPERM" ||
          error.code === "EACCES" ||
          error.code === "EBUSY");

      if (!transient || attempt === 5) {
        throw error;
      }

      await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
    }
  }
}
