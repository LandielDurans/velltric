import { randomBytes, randomUUIDv7 } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import {
  RandomUuidV7ProjectIdSource,
  SqliteProjectStore,
} from "@velltric/infrastructure";

import { buildServer } from "./http/server.js";
import { dataFiles } from "./runtime/data-directory.js";
import {
  acquireInstanceLock,
  type LockProbes,
  type LockRecord,
  releaseInstanceLock,
} from "./runtime/instance-lock.js";
import { removeDaemonState, writeDaemonState } from "./runtime/state-file.js";

export interface RunningDaemon {
  /** Address the server is bound to; always `127.0.0.1`. */
  readonly address: string;
  readonly port: number;
  readonly instanceId: string;
  /** Closes the server and the store, then removes the state and lock files. */
  stop(): Promise<void>;
}

export interface DaemonOptions {
  readonly dataDirectory: string;
  readonly version: string;
  readonly platform: string;
  readonly pid: number;
  readonly probes: LockProbes;
}

/**
 * Starts the daemon: creates the data directory if needed, takes the instance
 * lock, opens the project store, listens on 127.0.0.1 with a port chosen by
 * the operating system, and writes the state file once listening.
 *
 * Anything created before a failure is released again.
 */
export async function startDaemon(
  options: DaemonOptions,
): Promise<RunningDaemon> {
  const { dataDirectory } = options;

  // On Linux a new directory is private to the user. On Windows, POSIX modes
  // have no effect and the default location relies on the profile ACL.
  await mkdir(
    dataDirectory,
    options.platform === "win32"
      ? { recursive: true }
      : { recursive: true, mode: 0o700 },
  );

  const lock: LockRecord = { pid: options.pid, instanceId: randomUUIDv7() };
  await acquireInstanceLock(dataDirectory, lock, options.probes);

  const cleanups: (() => Promise<void> | void)[] = [
    () => releaseInstanceLock(dataDirectory, lock),
  ];
  const cleanUp = async (): Promise<void> => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      await cleanup();
    }
  };

  try {
    const projectStore = SqliteProjectStore.open(
      join(dataDirectory, dataFiles.database),
    );
    cleanups.push(() => {
      projectStore.close();
    });

    const token = randomBytes(32).toString("base64url");
    const server = buildServer({
      projectStore,
      projectIdSource: new RandomUuidV7ProjectIdSource(),
      token,
      instanceId: lock.instanceId,
      version: options.version,
      boundPort: () => {
        const address = server.server.address();
        return typeof address === "object" && address !== null
          ? address.port
          : undefined;
      },
    });
    cleanups.push(() => server.close());

    await server.listen({ host: "127.0.0.1", port: 0 });
    const address = server.server.address() as AddressInfo;

    cleanups.push(() => removeDaemonState(dataDirectory));
    await writeDaemonState(dataDirectory, {
      schemaVersion: 1,
      instanceId: lock.instanceId,
      pid: options.pid,
      port: address.port,
      token,
      startedAt: new Date().toISOString(),
      version: options.version,
    });

    return {
      address: address.address,
      port: address.port,
      instanceId: lock.instanceId,
      stop: cleanUp,
    };
  } catch (error) {
    await cleanUp();
    throw error;
  }
}
