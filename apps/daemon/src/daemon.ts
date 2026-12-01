import { randomBytes, randomUUIDv7 } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { ScanJobs, SessionManager } from "@velltric/core";
import {
  FileArtifactStore,
  RandomUuidV7CaptureIdSource,
  NodeDnsHostResolver,
  PlaywrightBrowser,
  RandomUuidV7JobIdSource,
  workspaceSchemaVersion,
  RandomUuidV7ProjectIdSource,
  RandomUuidV7ReferenceIdSource,
  RandomUuidV7ScopeGrantIdSource,
  RandomUuidV7SessionIdSource,
  SqliteWorkspaceDatabase,
  WhatwgUrlParser,
} from "@velltric/infrastructure";

import { buildServer } from "./http/server.js";
import { JobEventBus } from "./http/job-event-bus.js";
import { dataFiles } from "@velltric/client/node";
import {
  acquireInstanceLock,
  DaemonAlreadyRunningError,
  holdsInstanceLock,
  type LockProbes,
  type LockRecord,
  releaseInstanceLock,
} from "./runtime/instance-lock.js";
import {
  removeDaemonAdminStateOf,
  removeDaemonStateOf,
  writeDaemonAdminState,
  writeDaemonState,
} from "./runtime/state-file.js";

export interface RunningDaemon {
  /** Address the server is bound to; always `127.0.0.1`. */
  readonly address: string;
  readonly port: number;
  readonly instanceId: string;
  /**
   * Closes the server and the store, then removes the state, admin and lock
   * files.
   */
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
  // Every step runs even if an earlier one fails; the first failure is
  // reported afterwards.
  const cleanUp = async (): Promise<void> => {
    const failures: unknown[] = [];

    for (const cleanup of cleanups.splice(0).reverse()) {
      try {
        await cleanup();
      } catch (error) {
        failures.push(error);
      }
    }

    if (failures.length > 0) {
      throw failures[0];
    }
  };

  try {
    const database = SqliteWorkspaceDatabase.open(
      join(dataDirectory, dataFiles.database),
    );
    cleanups.push(() => {
      database.close();
    });

    const artifactStore = await FileArtifactStore.open(
      join(dataDirectory, dataFiles.artifacts),
      options.platform,
    );
    // Content a crash left between its publication and its record is
    // removed before anything is served; nothing is being published yet.
    const referenced = database.snapshots.referencedDigests();
    await artifactStore.sweep((sha256) => referenced.has(sha256));
    const databaseLocation = join(dataDirectory, dataFiles.database);
    const urlParser = new WhatwgUrlParser();
    const hostResolver = new NodeDnsHostResolver();
    const sessionManager = new SessionManager({
      projectStore: database.projects,
      scopeGrantStore: database.scopeGrants,
      urlParser,
      hostResolver,
      browser: new PlaywrightBrowser(),
      sessionIdSource: new RandomUuidV7SessionIdSource(),
      clock: { now: () => Date.now() },
      artifactStore,
      snapshotStore: database.snapshots,
      captureIdSource: new RandomUuidV7CaptureIdSource(),
      referenceStore: database.references,
      producer: { name: "velltric", version: options.version },
    });
    // Browser sessions end before the store closes, and idle ones are closed
    // every minute.
    const idleCheck = setInterval(() => {
      // A browser that fails to stop must not end the daemon.
      sessionManager.expireIdle().catch(() => undefined);
    }, 60_000);
    idleCheck.unref();
    cleanups.push(async () => {
      clearInterval(idleCheck);
      await sessionManager.closeAll();
    });

    const jobEventBus = new JobEventBus();
    // Jobs a previous run left unfinished are interrupted before anything
    // new is accepted; this run's are interrupted before sessions and the
    // store close.
    const scanJobs = new ScanJobs({
      projectStore: database.projects,
      scopeGrantStore: database.scopeGrants,
      urlParser,
      hostResolver,
      jobStore: database.jobs,
      jobIdSource: new RandomUuidV7JobIdSource(),
      clock: { now: () => Date.now() },
      timer: {
        start: (milliseconds, callback) => {
          const handle = setTimeout(callback, milliseconds);
          handle.unref();
          return {
            cancel: () => {
              clearTimeout(handle);
            },
          };
        },
      },
      sessions: sessionManager,
      jobEvents: jobEventBus,
    });
    scanJobs.recover();
    cleanups.push(() => {
      scanJobs.stop();
    });

    const token = randomBytes(32).toString("base64url");
    // A separate credential, new at every start, is required to grant or
    // revoke navigation scope. Only clients run by a person read it.
    const adminToken = randomBytes(32).toString("base64url");
    const server = buildServer({
      projectStore: database.projects,
      projectIdSource: new RandomUuidV7ProjectIdSource(),
      referenceStore: database.references,
      referenceIdSource: new RandomUuidV7ReferenceIdSource(),
      urlParser,
      scopeGrantStore: database.scopeGrants,
      scopeGrantIdSource: new RandomUuidV7ScopeGrantIdSource(),
      hostResolver,
      sessionManager,
      scanJobs,
      jobEventBus,
      snapshotStore: database.snapshots,
      artifactStore,
      token,
      adminToken,
      instanceId: lock.instanceId,
      version: options.version,
      schemaVersion: workspaceSchemaVersion,
      projectEraser: {
        eraseProject: (projectId) => database.eraseProject(projectId),
      },
      databaseBytes: async () => {
        let bytes = 0;
        for (const suffix of ["", "-wal", "-shm"]) {
          bytes += (
            await stat(`${databaseLocation}${suffix}`).catch(() => ({
              size: 0,
            }))
          ).size;
        }
        return bytes;
      },
      boundPort: () => {
        const address = server.server.address();
        return typeof address === "object" && address !== null
          ? address.port
          : undefined;
      },
    });
    cleanups.push(() => server.close());
    // Event streams never end on their own: they close before the server
    // waits for its connections.
    cleanups.push(() => {
      jobEventBus.closeAll();
    });

    await server.listen({ host: "127.0.0.1", port: 0 });
    const address = server.server.address() as AddressInfo;

    // Another start may have taken the lock over while this one was opening
    // the store and the server; publish the state only while holding it.
    if (!(await holdsInstanceLock(dataDirectory, lock))) {
      throw new DaemonAlreadyRunningError();
    }

    // The admin file is written first, so it is in place whenever daemon.json
    // announces the instance.
    cleanups.push(() =>
      removeDaemonAdminStateOf(dataDirectory, lock.instanceId),
    );
    await writeDaemonAdminState(dataDirectory, {
      schemaVersion: 1,
      instanceId: lock.instanceId,
      adminToken,
    });

    cleanups.push(() => removeDaemonStateOf(dataDirectory, lock.instanceId));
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
    try {
      await cleanUp();
    } catch {
      // The start failure is the error worth reporting.
    }
    throw error;
  }
}
